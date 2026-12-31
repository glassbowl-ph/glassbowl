import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react'

import { CloseIcon } from '../icons'

/** A modal dialog (the native ``<dialog>``, so focus stays inside and Escape closes it). Render
 * it to open it; ``onClose`` runs on Escape, the close button or a click on the backdrop. Focus
 * starts on the child marked ``data-autofocus``, when there is one: a destructive dialog marks its
 * Cancel, so a second Enter never confirms. On closing, focus goes back to what opened it, or to
 * ``returnFocus`` when that's gone (a menu item that closed with its menu). */
export function Dialog({
  title,
  icon,
  tone,
  onClose,
  returnFocus,
  children,
}: {
  title: ReactNode
  icon?: ReactNode
  tone?: 'danger'
  onClose: () => void
  returnFocus?: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    // Removing an open dialog doesn't hand focus back the way close() does, so do it here.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const fallback = returnFocus?.current ?? null
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '') // jsdom
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      if (typeof dialog.close === 'function') dialog.close()
      if (opener?.isConnected) opener.focus()
      else if (fallback?.isConnected) fallback.focus()
    }
  }, [returnFocus])

  return (
    <dialog
      ref={ref}
      className={tone ? `dialog dialog--${tone}` : 'dialog'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // Only a click outside the box: one in its padding also targets the <dialog>.
        const box = ref.current?.getBoundingClientRect()
        const outside =
          box !== undefined &&
          (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
        if (event.target === ref.current && outside) onClose()
      }}
    >
      <div className="dialog__head">
        {icon}
        <h2 id={titleId} className="dialog__title">
          {title}
        </h2>
        <button type="button" className="dialog__close" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {children}
    </dialog>
  )
}
