// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './index.js';

afterEach(cleanup);

function Harness(props: { closeOnBackdrop?: boolean; withInitial?: boolean; empty?: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Delete project"
        description="This cannot be undone."
        closeOnBackdrop={props.closeOnBackdrop ?? true}
        hideCloseButton={props.empty === true}
        {...(props.withInitial ? { initialFocus: cancel } : {})}
        footer={
          props.empty ? undefined : (
            <>
              <button type="button" ref={cancel} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button">Confirm</button>
            </>
          )
        }
      >
        {props.empty ? <p>Nothing to focus</p> : <input aria-label="Type the name" />}
      </Modal>
    </>
  );
}

const open = (): HTMLElement => {
  const trigger = screen.getByRole('button', { name: 'Open' });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
};

describe('Modal', () => {
  it('renders nothing while closed', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is an aria-modal dialog labelled and described, in a portal on body', () => {
    const { container } = render(<Harness />);
    open();
    const dialog = screen.getByRole('dialog', { name: 'Delete project' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe('This cannot be undone.');
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
  });

  it('focuses the first field (not the × button) on open, locks scroll, Esc closes and restores focus', () => {
    render(<Harness />);
    const trigger = open();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Type the name' }));
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('');
  });

  it('initialFocus wins', () => {
    render(<Harness withInitial />);
    open();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('traps Tab and Shift+Tab inside', () => {
    render(<Harness />);
    open();
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Close' });
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    confirm.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    // A Tab in the middle is left to the browser.
    const input = screen.getByRole('textbox');
    input.focus();
    const ev = fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(ev).toBe(true);
    fireEvent.keyDown(dialog, { key: 'a' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('with nothing focusable the dialog itself holds focus', () => {
    render(<Harness empty />);
    open();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(dialog);
  });

  it('pulls focus back when it escapes', () => {
    render(<Harness />);
    const trigger = open();
    trigger.focus();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('close button and backdrop close; backdrop can be disabled; clicks inside do not close', () => {
    const { unmount } = render(<Harness />);
    open();
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.mouseDown(document.querySelector('.sb-modal-backdrop') as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    render(<Harness closeOnBackdrop={false} />);
    open();
    fireEvent.mouseDown(document.querySelector('.sb-modal-backdrop') as Element);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('alertdialog role and sizes; scroll lock survives nested modals', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <Modal open onClose={onClose} title="Outer" size="lg">
          <button type="button">a</button>
        </Modal>
        <Modal open onClose={onClose} title="Inner" role="alertdialog" size="sm">
          <button type="button">b</button>
        </Modal>
      </>,
    );
    expect(screen.getByRole('alertdialog', { name: 'Inner' }).className).toContain('sb-modal--sm');
    expect(screen.getByRole('dialog', { name: 'Outer' }).className).toContain('sb-modal--lg');
    rerender(
      <Modal open onClose={onClose} title="Outer" size="lg">
        <button type="button">a</button>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<Modal open={false} onClose={onClose} title="Outer" />);
    expect(document.body.style.overflow).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });
});
