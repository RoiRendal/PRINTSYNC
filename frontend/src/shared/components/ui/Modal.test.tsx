import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Modal } from './Modal';

describe('Modal keyboard ownership', () => {
  it('moves focus inside, wraps Tab, isolates the page and restores focus', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = render(<Modal isOpen onClose={() => {}} title="Details"><button>Save</button></Modal>);
    const close = screen.getByRole('button', { name: 'Close modal' });
    const save = screen.getByRole('button', { name: 'Save' });
    expect(close).toHaveFocus();
    expect(opener.inert).toBe(true);
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(save).toHaveFocus();
    view.unmount();
    expect(opener).toHaveFocus();
    expect(opener.inert).toBeFalsy();
    opener.remove();
  });
  it('only dismisses the top dialog with Escape', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const view = render(<Modal isOpen onClose={outer} title="Outer"><Modal isOpen onClose={inner} title="Inner"><button>Inner action</button></Modal></Modal>);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
    view.unmount();
    expect(outside.inert).toBeFalsy();
    outside.remove();
  });
});

it('mandatory choices omit dismissal and focus the first real action', () => {
 const close = vi.fn(); render(<Modal isOpen dismissible={false} onClose={close} title="Restore"><button>Restore draft</button></Modal>);
 expect(screen.queryByRole('button', {name:'Close modal'})).toBeNull();
 expect(screen.getByRole('button', {name:'Restore draft'})).toHaveFocus();
 fireEvent.keyDown(document, {key:'Escape'});
 expect(close).not.toHaveBeenCalled();
});
