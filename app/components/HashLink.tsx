"use client"

import { usePathname } from "next/navigation"
import { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react"

export function HashLink({
  targetId,
  className,
  onClick,
  children,
  ...linkProps
}: {
  targetId: string
  className?: string
  onClick?: () => void
  children: ReactNode
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "onClick" | "href">) {
  const pathname = usePathname()
  // En las especialidades #reserva identifica el formulario, no las tarifas.
  const local = pathname === "/" || (targetId === "faq" && pathname.startsWith("/tratamientos/"))

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.()
    if (!local || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()

    const element = document.getElementById(targetId)

    if (!element) {
      window.location.href = `/#${targetId}`
      return
    }

    element.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" })
    window.history.replaceState(null, "", `#${targetId}`)
  }

  return (
    <a href={local ? `#${targetId}` : `/#${targetId}`} onClick={handleClick} className={className} {...linkProps}>
      {children}
    </a>
  )
}
