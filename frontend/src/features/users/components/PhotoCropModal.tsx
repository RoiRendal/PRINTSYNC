import { useCallback, useEffect, useRef, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import 'react-easy-crop/react-easy-crop.css';
import { Button, Label, Modal } from '../../../shared/components/ui';

export interface PhotoCropModalProps {
  /** The picked file, already read into a data URL — or `null` when the step is closed. */
  sourceDataUrl: string | null;
  /** The file name, kept so the cropped upload keeps a recognisable name. */
  fileName: string;
  onCancel: () => void;
  /** Receives the cropped square as a data URL, plus the size in bytes. */
  onConfirm: (result: { dataUrl: string; sizeBytes: number }) => void;
}

/**
 * The edge of the square written out, in pixels.
 *
 * 512 is a deliberate middle: the photo renders at 28px in the header and 32px
 * in the directory, so 512 covers a 2× display of the largest use with room to
 * spare, at a fraction of the bytes a straight upload of a phone photo would
 * cost. It is the *stored* copy — the bucket still caps the upload at 2 MB
 * afterwards, and a 512px PNG/JPEG is far below that.
 */
const CROP_OUTPUT_PX = 512;

/** Quality for the JPEG/WebP re-encode. 0.9 is visually lossless at this size. */
const CROP_QUALITY = 0.9;

/** Zoom bounds. `minZoom` is 1 because `objectFit="contain"` already fits the image. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

/**
 * Draw the chosen square out of the source image, at `CROP_OUTPUT_PX`.
 *
 * `area` is the rectangle `react-easy-crop` reports in **source-image pixels**
 * via `onCropComplete` — it has already done the work of mapping the on-screen
 * crop box back through the zoom and pan, so nothing here re-derives that.
 *
 * The output type is picked from the SOURCE, and only JPEG and WebP are
 * re-encoded: a PNG keeps its alpha, but a photo with no alpha is re-encoded as
 * JPEG because a 512px PNG of a photograph is several times the size of the
 * same picture as JPEG. An SVG never reaches here — it cannot be drawn into a
 * canvas at a meaningful resolution, and the caller's picker already refuses
 * anything the bucket would not take.
 *
 * A transparent canvas fill is painted first, so a PNG with alpha does not come
 * back with black where the transparency was.
 */
async function cropToSquareDataUrl(sourceDataUrl: string, area: Area): Promise<{ dataUrl: string; sizeBytes: number }> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('The selected image could not be loaded.'));
    element.src = sourceDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = CROP_OUTPUT_PX;
  canvas.height = CROP_OUTPUT_PX;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not prepare the photo.');

  /* JPEG has no alpha channel, so a transparent pixel would become black.
     Filling white first is what stops a cut-out logo or a PNG with a soft
     edge from arriving with a black border. */
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, CROP_OUTPUT_PX, CROP_OUTPUT_PX);
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, CROP_OUTPUT_PX, CROP_OUTPUT_PX);

  const isJpeg = sourceDataUrl.startsWith('data:image/jpeg');
  const type = isJpeg ? 'image/jpeg' : 'image/webp';
  const dataUrl = canvas.toDataURL(type, CROP_QUALITY);

  /* The byte count the bucket will see, measured from the payload rather than
     estimated — this is the number the 2 MB ceiling is applied to. */
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const sizeBytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);

  return { dataUrl, sizeBytes };
}

/**
 * The square-crop step between picking a photo and uploading it.
 *
 * A profile photo is rendered in a square box in both places it appears, so the
 * square that gets STORED should be the one the admin chose — not whatever a
 * centre crop happens to land on. Cropping here also means the picture is small
 * (512px) and already the right shape, so nothing downstream has to guess.
 *
 * `aspect={1}` is the whole point: react-easy-crop is told the crop is square and
 * cannot be dragged into any other shape, so the constraint is enforced by the
 * control rather than validated after the fact.
 *
 * Nothing here animates — the crop box moves on the pointer, the zoom follows
 * the slider, and both are instantaneous. That is the app's standing rule and
 * the library happens to honour it (its stylesheet carries no easing).
 */
export function PhotoCropModal({ sourceDataUrl, fileName, onCancel, onConfirm }: PhotoCropModalProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The rectangle the cropper last reported.
   *
   * Held in a ref rather than state because it is only read at the moment
   * Confirm is pressed — putting it in state would re-render the whole dialog,
   * and the cropper with it, on every pointer move.
   */
  const croppedAreaRef = useRef<Area | null>(null);

  const isOpen = sourceDataUrl !== null;

  /* Reset per file. Without this, opening the crop on a second photo would
     start at the first photo's pan and zoom, framed on the wrong part of a
     different picture. */
  useEffect(() => {
    if (sourceDataUrl === null) return;
    setCrop({ x: 0, y: 0 });
    setZoom(MIN_ZOOM);
    setError(null);
    setIsWorking(false);
    croppedAreaRef.current = null;
  }, [sourceDataUrl]);

  const handleCropComplete = useCallback((_area: Area, areaPixels: Area) => {
    croppedAreaRef.current = areaPixels;
  }, []);

  const handleConfirm = async () => {
    if (!sourceDataUrl) return;
    const area = croppedAreaRef.current;
    if (!area) {
      /* The cropper reports its area on mount, so this is only reachable if the
         image failed to load — but it guards a `null` that would otherwise be
         dereferenced in the draw call below. */
      setError('The photo is still loading. Try again in a moment.');
      return;
    }

    setIsWorking(true);
    setError(null);
    try {
      onConfirm(await cropToSquareDataUrl(sourceDataUrl, area));
    } catch (cropError) {
      setError(cropError instanceof Error ? cropError.message : 'The photo could not be cropped.');
      setIsWorking(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={isWorking ? () => undefined : onCancel}
      title="Crop photo"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onCancel} disabled={isWorking}>
            Cancel
          </Button>
          <Button type="button" variant="primary" onClick={handleConfirm} isLoading={isWorking}>
            Apply
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-app-text-muted dark:text-zinc-500">
          Drag to reposition and use the slider to zoom. A profile photo is shown as a square, so
          this is what will be saved for {fileName}.
        </p>

        {/*
          The cropper needs a positioned box of its own: it fills its parent
          absolutely. `touch-none` is set by the library's own stylesheet, which
          is what lets a touch drag pan the image instead of scrolling the page.
        */}
        <div className="relative h-64 w-full overflow-hidden rounded-[var(--radius-card)] bg-[var(--app-surface-sub)]">
          {sourceDataUrl && (
            <Cropper
              image={sourceDataUrl}
              crop={crop}
              zoom={zoom}
              aspect={1}
              cropShape="rect"
              showGrid
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              zoomSpeed={0.4}
              /* `contain` shows the whole picture while framing, so nothing is
                 hidden outside the crop box that the admin cannot pan to. */
              objectFit="contain"
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={handleCropComplete}
              /* The scroll wheel is left to the page: zooming on wheel would
                 swallow the dialog's own scroll, and a slider is already
                 provided for it. */
              zoomWithScroll={false}
            />
          )}
        </div>

        <div className="space-y-1.5">
          {/*
            A real `<label for>`, not a span: the slider is the one control here
            that a screen reader has to be told the name of, and a span beside it
            would leave it announced as an unnamed range input.
          */}
          <Label htmlFor="profile-photo-zoom">Zoom</Label>
          <input
            id="profile-photo-zoom"
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
            className="w-full cursor-pointer accent-[var(--color-app-accent)]"
          />
        </div>

        {error && <p className="text-xs text-red-700 dark:text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}
