import type { Metadata } from "next"
import Image from "next/image"
import { CalendarClock, MapPin, Phone } from "lucide-react"
import { ContactRequestForm } from "../components/ContactRequestForm"
import { FreeCallTrigger } from "../components/FreeCallTrigger"
import { DoctoraliaLogo, InstagramLogo, WhatsAppLogo } from "../components/BrandIcons"
import { DoctoraliaWidget } from "../components/DoctoraliaWidget"
import { Header as SiteHeader } from "../components/Header"
import { SiteFooter } from "../components/SiteFooter"
import { pageMetadata } from "../data/seo"
import { ProfessionalSchema } from "../components/ProfessionalSchema"
import { address, danielaProfile, doctoraliaUrl, instagramUrl, phoneHref, whatsappUrl } from "../data/site"

export const metadata: Metadata = pageMetadata(
  "/contacto",
  "Contacto y solicitud de sesión | Daniela López Psicóloga",
  "Consulta horarios para una sesión en Chamartín, Madrid, u online. Escríbeme por WhatsApp o usa el formulario. Consulta disponibilidad para solicitar una sesión.",
)

export default function ContactPage() {
 return (
 <main className="min-h-screen bg-[linear-gradient(180deg,#FFFEFA_0%,#EAF1DE_100%)] text-marino">
 <ProfessionalSchema page="contacto" />
 <SiteHeader whatsappUrl={whatsappUrl} doctoraliaUrl={doctoraliaUrl} instagramUrl={instagramUrl} />

 <section data-no-reveal className="mx-auto grid max-w-[1120px] grid-cols-1 gap-8 px-4 py-14 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8 lg:py-20">
 <div>

 <h1 className="mb-6 font-serif text-[2rem] font-semibold leading-tight sm:text-5xl">
 Contacto para solicitar una sesión de psicología en Chamartín
 </h1>

 <p className="mb-6 text-lg leading-relaxed text-texto-2">
 Te responderé para revisar horarios y acordar una cita en Madrid u online. Basta con tus datos de contacto.
 </p>
 <a href="#formulario" data-event="click_contact_form" data-location="contact_page_top" data-page="contact" data-channel="internal_cta" className="btn btn--primary mb-4 w-full lg:hidden">Ir al formulario</a>

 <FreeCallTrigger data-event="click_free_call" data-location="contact_page_banner" data-page="contact" data-channel="form" className="mb-5 flex w-full items-center gap-4 rounded-[20px] border border-lavanda-600/20 bg-white/70 p-5 text-left shadow-1 transition-colors hover:bg-white">
 <span className="icon-box flex h-12 w-12 shrink-0 items-center justify-center">
 <CalendarClock className="h-6 w-6 text-marino" aria-hidden="true" />
 </span>
 <span>
 <span className="block font-medium text-marino">¿Prefieres hablar antes?</span>
 <span className="mt-1 block text-sm leading-relaxed text-texto-2">Solicita una llamada de orientación gratuita de 15 minutos.</span>
 </span>
 </FreeCallTrigger>

 <div className="grid gap-4">
 <a href={whatsappUrl} data-event="click_whatsapp" data-location="contact_page_top" data-page="contact" data-channel="whatsapp" className="flex items-center gap-4 rounded-lg border border-linea bg-whatsapp p-5 font-bold text-white shadow-1">
 <WhatsAppLogo className="h-7 w-7" />
 Escribir por WhatsApp
 </a>
 <a href={phoneHref} className="flex items-center gap-4 rounded-lg border border-linea bg-white p-5 shadow-1">
 <Phone className="h-6 w-6 text-lavanda-600" />
 <span><span className="block font-bold">{danielaProfile.phone}</span><span className="text-sm text-texto-2">Teléfono</span></span>
 </a>
 <div className="flex items-center gap-4 rounded-lg border border-linea bg-white p-5 shadow-1">
 <MapPin className="h-6 w-6 text-lavanda-600" />
 <span>
 <span className="block font-bold">{address}</span>
 <span className="block text-sm font-medium text-texto-2/80">Consulta independiente dentro del centro Psicotep</span>
 </span>
 </div>
 </div>

 <div className="mt-6 flex flex-wrap gap-3">
 <a href={instagramUrl} target="_blank" rel="noopener noreferrer" data-event="click_instagram" data-location="contact_block" data-page="contact" data-channel="instagram" className="inline-flex items-center gap-2 rounded-xl border border-linea bg-white px-5 py-3 font-bold text-marino shadow-1">
 <InstagramLogo className="h-5 w-5" />
 Instagram
 </a>
 <a href={doctoraliaUrl} target="_blank" rel="noopener noreferrer" data-event="click_doctoralia" data-location="contact_block" data-page="contact" data-channel="doctoralia" className="inline-flex items-center gap-2 rounded-xl border border-linea bg-white px-5 py-3 font-bold text-marino shadow-1">
 <DoctoraliaLogo className="h-5 w-5" />
 Doctoralia
 </a>
 </div>
 <figure className="mt-8 overflow-hidden rounded-lg border border-linea bg-white shadow-1">
 <Image
 src="/daniela-contacto.webp"
 alt="Daniela López Meléndez, psicóloga general sanitaria, en su consulta de Chamartín"
 width={1315}
 height={1196}
 loading="lazy"
 sizes="(min-width: 1024px) 460px, 100vw"
 className="aspect-square w-full object-cover object-center"
 />
 </figure>
 </div>

 <div id="formulario" className="scroll-mt-24"><ContactRequestForm page="contact" /></div>
 </section>

 <section className="border-t border-linea-fuerte bg-crema/60 py-14 lg:py-20">
 <div className="mx-auto max-w-[1120px] px-4 sm:px-6 lg:px-8">
 <div className="mx-auto mb-8 max-w-2xl text-center">
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-lavanda-600">Reserva online</p>
 <h2 className="mb-4 font-serif text-2xl font-semibold text-marino sm:text-3xl">
 Elige día y hora en la agenda de Doctoralia
 </h2>
 <p className="text-texto-2">
 Si prefieres no escribir antes, puedes solicitar una sesión directamente en la agenda de Daniela.
 </p>
 </div>
 {process.env.VERCEL_ENV === "production" ? <DoctoraliaWidget page="contact" type="big_with_calendar" opinion={false} label="Reservar cita en Doctoralia" /> : <a className="btn btn--secondary" href={doctoraliaUrl}>Ver agenda en Doctoralia</a>}
 </div>
 </section>
 <SiteFooter page="contact" />
 </main>
 )
}
