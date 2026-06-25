"use client";
export function ReloadButton() {
  return (
    <button onClick={() => location.reload()} className="btn-primary">
      Try again
    </button>
  );
}
