import { useEffect, useRef } from "react";
import { useApp } from "../store";
import { Modal } from "./Modal";

export function ConfirmDialog() {
  const confirm = useApp((s) => s.confirm);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), [confirm]);
  if (!confirm) return null;
  const close = () => useApp.setState({ confirm: null });
  return (
    <Modal title={confirm.title} onClose={close}>
      <p className="confirm-body">{confirm.body}</p>
      <div className="modal-actions">
        <button onClick={close}>Cancel</button>
        <button
          ref={button}
          className="danger"
          onClick={() => {
            close();
            confirm.onConfirm();
          }}
        >
          {confirm.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
