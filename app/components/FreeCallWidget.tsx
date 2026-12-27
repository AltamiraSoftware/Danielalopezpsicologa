"use client"

import { useEffect, useRef } from "react"
import { CalendarClock, X } from "lucide-react"
import { FreeCallRequestForm } from "./FreeCallRequestForm"

export function FreeCallWidget({ isOpen, onOpen, onClose }: { isOpen: boolean; onOpen: () => void; onClose: () => void }) {

  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element || !isOpen) return
    element.showModal()
    return () => element.close()
  }, [isOpen])

  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        data-event="open_free_call_form"
        data-location="floating"
        data-page="landing"
        data-channel="form"
        className="fixed bottom-20 right-4 z-50 hidden items-center gap-2 rounded-full border border-marino bg-marino px-5 py-3 font-brand text-sm font-medium text-white shadow-[0_18px_42px_-20px_rgba(38,56,91,0.6)] transition-all hover:-translate-y-0.5 hover:bg-marino-900 sm:bottom-6 sm:right-6 sm:inline-flex"
        aria-haspopup="dialog"
      >
        <CalendarClock className="h-5 w-5 text-lavanda" aria-hidden="true" />
        Solicita tu llamada gratuita
      </button>

      {isOpen && (
        <dialog ref={dialog} onCancel={onClose} aria-labelledby="free-call-dialog-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-[28px] bg-crema shadow-2 backdrop:bg-marino/45 backdrop:backdrop-blur-sm">
            <div className="flex justify-end px-4 pt-4">
              <button type="button" onClick={onClose} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-marino transition-colors hover:bg-lavanda-100" aria-label="Cerrar formulario de llamada gratuita">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div id="free-call-dialog-title" className="sr-only">Solicita tu llamada gratuita</div>
              <FreeCallRequestForm compact page="landing" source="free_call_floating" statusId="free-call-widget-status" />
            </div>
        </dialog>
      )}
    </>
  )
}
