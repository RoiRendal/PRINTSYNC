import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PhotoCropModal } from './PhotoCropModal';

/*
 * The square-crop step between picking a photo and uploading it.
 *
 * What this file has to defend, and why:
 *
 * 1. **The crop is square by construction.** `aspect={1}` is the whole feature —
 *    the request was "crop photo (1:1)". If that prop drifts, the stored photo
 *    stops being square and the gallery box starts cropping again, which is the
 *    exact thing this step exists to prevent.
 *
 * 2. **A reset per file.** Opening the cropper on a second photo must not start
 *    at the first photo's pan and zoom. That bug is invisible with one file and
 *    routine with two.
 *
 * 3. **The confirm path draws and measures.** jsdom has no canvas and no image
 *    decoding, so `react-easy-crop` and the canvas API are stubbed. The stub
 *    reports a known pixel area, which is what lets the output size be asserted
 *    rather than assumed.
 */

/** The pixel rectangle the stubbed cropper reports, mirrored for the assertions. */
const REPORTED_AREA = { x: 40, y: 10, width: 300, height: 300 };

/**
 * A stand-in for `react-easy-crop`.
 *
 * It captures the props it is given — which is how `aspect` and the zoom bounds
 * are asserted — and it reports a crop area on mount, exactly as the real
 * component does once the image has loaded. That report is what populates the
 * ref the modal reads at Confirm time.
 *
 * `vi.mock` is hoisted above the module body, so the factory cannot close over
 * anything declared below it — hence the state living on a plain object created
 * inside the factory and read back out through the mocked module's exports.
 */
vi.mock('react-easy-crop', () => {
  /*
   * ⚠ Declared INSIDE the factory, not above it.
   *
   * `vi.mock` is hoisted above every `const` in the module, so a factory that
   * closed over `REPORTED_AREA` would read it while it is still in the temporal
   * dead zone — the throw is swallowed and `onCropComplete` simply never fires,
   * which looks exactly like the component failing to report.
   */
  const reportedArea = { x: 40, y: 10, width: 300, height: 300 };
  const state: { props: Record<string, unknown> | null; autoReport: boolean } = {
    props: null,
    autoReport: true,
  };

  return {
    default: (props: Record<string, unknown>) => {
      state.props = props;
      if (state.autoReport) {
        const complete = props.onCropComplete as (area: unknown, pixels: unknown) => void;
        /*
         * Report after EVERY render, not just the first.
         *
         * The real library re-reports whenever the crop box changes, and that
         * matters here: the modal's `useEffect` keyed on `sourceDataUrl` resets
         * `croppedAreaRef.current = null` when a file arrives, and an effect
         * runs AFTER the render that mounted the cropper. A once-only report
         * would be written and then immediately wiped, leaving Confirm to see
         * `null` and refuse with "the photo is still loading".
         *
         * Re-reporting on every render is also the truthful model of the
         * library's behaviour, so the modal is exercised for real rather than
         * propped up by a conveniently-timed single call.
         */
        queueMicrotask(() => complete(reportedArea, reportedArea));
      }
      return <div data-testid="cropper" />;
    },
    /** Test-only handles onto the captured props and the auto-report switch. */
    __state: state,
  };
});

/* Read the handles back out of the mocked module. */
import * as cropperModule from 'react-easy-crop';

const cropperState = (cropperModule as unknown as {
  __state: { props: Record<string, unknown> | null; autoReport: boolean };
}).__state;

/** The last `drawImage` call's source rectangle, so the mapping can be asserted. */
const drawImageCalls: unknown[][] = [];

beforeEach(() => {
  drawImageCalls.length = 0;
  // The stub reports on every render, like the real library does on a crop change.
  cropperState.autoReport = true;
  cropperState.props = null;

  // --- canvas -----------------------------------------------------------------
  const context = {
    fillStyle: '',
    fillRect: vi.fn(),
    drawImage: vi.fn((...args: unknown[]) => {
      drawImageCalls.push(args);
    }),
  };
  /*
   * `prototype`, not the instance: the modal builds its canvas with
   * `document.createElement('canvas')`, so the methods have to be shadowed at
   * the prototype for a canvas it creates itself to be stubbed.
   */
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => context,
  ) as unknown as HTMLCanvasElement['getContext'];
  // A tiny, valid base64 payload — the modal measures it to report `sizeBytes`.
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/webp;base64,AAAAAA==');

  // --- image decoding ---------------------------------------------------------
  // jsdom never fires `load`, so the modal's `await` would hang forever without
  // this. `src` is set by the modal after the handlers are attached.
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    set(this: HTMLImageElement) {
      queueMicrotask(() => this.onload?.(new Event('load')));
    },
    get() {
      return '';
    },
  });
});


const SOURCE = 'data:image/jpeg;base64,SOURCEBYTES';

function renderModal(props: Partial<React.ComponentProps<typeof PhotoCropModal>> = {}) {
  const handlers = { onCancel: vi.fn(), onConfirm: vi.fn() };
  const result = render(
    <PhotoCropModal
      sourceDataUrl={SOURCE}
      fileName="maria.jpg"
      {...handlers}
      {...props}
    />,
  );
  return { ...result, handlers };
}

describe('PhotoCropModal — the square constraint', () => {
  it('tells the cropper the crop is 1:1', () => {
    renderModal();
    // The feature in one assertion: the control enforces the square, so nothing
    // downstream has to validate or re-crop it.
    expect(cropperState.props?.aspect).toBe(1);
  });

  it('shows no cropper at all when the step is closed', () => {
    renderModal({ sourceDataUrl: null });
    expect(screen.queryByTestId('cropper')).toBeNull();
  });

  it('pins the zoom bounds the slider and the cropper share', () => {
    renderModal();
    expect(cropperState.props?.minZoom).toBe(1);
    expect(cropperState.props?.maxZoom).toBe(3);
  });

  it('leaves the scroll wheel to the dialog', () => {
    // Zooming on wheel would swallow the dialog's own scroll, and a slider is
    // already provided for zoom.
    renderModal();
    expect(cropperState.props?.zoomWithScroll).toBe(false);
  });

  it('names the file it is about to replace, so the step is not anonymous', () => {
    renderModal();
    expect(screen.getByText(/maria\.jpg/)).toBeInTheDocument();
  });
});

describe('PhotoCropModal — the zoom slider', () => {
  it('drives the cropper from a labelled range input', () => {
    renderModal();
    const slider = screen.getByLabelText('Zoom') as HTMLInputElement;
    expect(slider).toHaveAttribute('type', 'range');
    expect(slider.min).toBe('1');
    expect(slider.max).toBe('3');

    fireEvent.change(slider, { target: { value: '2.5' } });
    // The slider is the source of truth and feeds the cropper its `zoom`.
    expect(cropperState.props?.zoom).toBe(2.5);
  });
});

describe('PhotoCropModal — confirming', () => {
  /*
   * ⚠ Let the mount report land before pressing Apply.
   *
   * The real cropper reports its area once the image has decoded, so a person
   * cannot reach Confirm before that has happened — the button is there, but the
   * crop it would hand over does not exist yet. Firing the click in the same
   * tick as `render` skips that and exercises a state no user can be in, which
   * is why it trips the "still loading" guard instead of the happy path.
   */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('draws the reported area and hands back a data URL with its byte size', async () => {
    const { handlers } = renderModal();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(handlers.onConfirm).toHaveBeenCalledTimes(1));

    const result = handlers.onConfirm.mock.calls[0][0] as { dataUrl: string; sizeBytes: number };
    expect(result.dataUrl).toBe('data:image/webp;base64,AAAAAA==');
    /*
     * "AAAAAA==" is 8 base64 characters: 6 bytes of payload less the 2 the `==`
     * stands for, i.e. 4 real bytes. Asserted as the DECODED length rather than
     * a number copied from the implementation, so this pins the arithmetic
     * against `Buffer` — the same answer the bucket would arrive at.
     */
    expect(result.sizeBytes).toBe(4);
    expect(result.sizeBytes).toBe(Buffer.from('AAAAAA==', 'base64').length);
  });

  it('crops from the pixels the cropper reported, not from the whole image', async () => {
    const { handlers } = renderModal();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(handlers.onConfirm).toHaveBeenCalled());

    // Signature: drawImage(image, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight)
    const call = drawImageCalls[0];
    expect(call[1]).toBe(REPORTED_AREA.x);
    expect(call[2]).toBe(REPORTED_AREA.y);
    expect(call[3]).toBe(REPORTED_AREA.width);
    expect(call[4]).toBe(REPORTED_AREA.height);
  });

  it('re-encodes a JPEG source as JPEG', async () => {
    // A 512px PNG of a photograph is several times the size of the same picture
    // as JPEG, so the source picks the output type.
    const toDataURL = HTMLCanvasElement.prototype.toDataURL as unknown as ReturnType<typeof vi.fn>;
    const { handlers } = renderModal();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(handlers.onConfirm).toHaveBeenCalled());

    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.9);
  });

  it('re-encodes a PNG source as WebP, keeping alpha', async () => {
    const toDataURL = HTMLCanvasElement.prototype.toDataURL as unknown as ReturnType<typeof vi.fn>;
    const { handlers } = renderModal({ sourceDataUrl: 'data:image/png;base64,PNGBYTES' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(handlers.onConfirm).toHaveBeenCalled());

    expect(toDataURL).toHaveBeenCalledWith('image/webp', 0.9);
  });

  it('never calls the page back when the cropper has reported nothing yet', async () => {
    // Reachable only if the image failed to load — but it guards a `null` that
    // would otherwise be dereferenced in the draw call.
    cropperState.autoReport = false; // stand in for an image that never decoded
    const { handlers } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(screen.getByText('The photo is still loading. Try again in a moment.')).toBeInTheDocument(),
    );
    expect(handlers.onConfirm).not.toHaveBeenCalled();
  });
});

describe('PhotoCropModal — cancelling', () => {
  it('hands control back without cropping anything', () => {
    const { handlers } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
  });
});

describe('PhotoCropModal — a second file starts fresh', () => {
  /*
   * ⚠ The reset this file exists for.
   *
   * Without it, opening the crop on a second photo begins at the first photo's
   * pan and zoom, framed on the wrong part of a different picture. Invisible
   * with one file, routine with two.
   */
  it('resets the zoom when a different file is supplied', () => {
    const { rerender } = renderModal();
    const slider = screen.getByLabelText('Zoom') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '2.5' } });
    expect((screen.getByLabelText('Zoom') as HTMLInputElement).value).toBe('2.5');

    rerender(
      <PhotoCropModal
        sourceDataUrl="data:image/png;base64,SECONDFILE"
        fileName="jose.png"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect((screen.getByLabelText('Zoom') as HTMLInputElement).value).toBe('1');
    expect(cropperState.props?.zoom).toBe(1);
  });

  it('clears a stale error when a new file arrives', async () => {
    cropperState.autoReport = false; // stand in for an image that never decoded
    const { rerender } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(screen.getByText('The photo is still loading. Try again in a moment.')).toBeInTheDocument(),
    );

    rerender(
      <PhotoCropModal
        sourceDataUrl="data:image/png;base64,SECONDFILE"
        fileName="jose.png"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.queryByText('The photo is still loading. Try again in a moment.')).toBeNull();
  });
});
