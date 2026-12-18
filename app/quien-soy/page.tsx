import type { Metadata } from "next"
import Image from "next/image"
import { GraduationCap, MapPin, Phone } from "lucide-react"
import { WhatsAppLogo } from "../components/BrandIcons"
import { Header as SiteHeader } from "../components/Header"
import { courses, degrees } from "../data/cv"
import { pageMetadata } from "../data/seo"
import { ProfessionalSchema } from "../components/ProfessionalSchema"
import { SiteFooter } from "../components/SiteFooter"
import { danielaProfile, doctoraliaUrl, instagramUrl, phoneHref, whatsappUrl } from "../data/site"

export const metadata: Metadata = pageMetadata(
  "/quien-soy",
  "Daniela López Meléndez | Psicóloga sanitaria en Madrid",
  "Conoce la formación y trayectoria de Daniela López Meléndez, psicóloga general sanitaria colegiada M-41829, especializada en psicología infantojuvenil.",
)

const card = "rounded-lg border border-linea bg-white p-6 shadow-1 "
const badge = "rounded-full border border-linea bg-white px-4 py-2 text-sm font-bold text-marino shadow-1"

export default function AboutPage() {
 return (
 <main className="min-h-screen bg-[linear-gradient(180deg,#FFFEFA_0%,#EAF1DE_100%)] text-marino">
 <ProfessionalSchema page="quien-soy" />
 <SiteHeader whatsappUrl={whatsappUrl} doctoraliaUrl={doctoraliaUrl} instagramUrl={instagramUrl} />

 <section data-no-reveal className="mx-auto grid max-w-[1120px] items-center gap-8 px-4 py-14 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8 lg:py-20">
 <div className="max-lg:order-last overflow-hidden rounded-lg border border-linea bg-white shadow-1">
 <Image
 src="/daniela-lopez-psicologa-sanitaria-madrid.webp"
 alt="Daniela López Meléndez, psicóloga sanitaria en Madrid"
 width={900}
 height={1125}
 priority
 sizes="(min-width: 1024px) 42vw, 100vw"
 className="aspect-[4/5] w-full object-cover object-top"
 />
 </div>

 <div>
 <p className="mb-3 inline-flex rounded-full border border-linea bg-white px-4 py-2 text-sm font-bold shadow-1">
 Formación y perfil profesional
 </p>
 <h1 className="mb-4 font-serif text-4xl font-semibold leading-tight sm:text-5xl">
 Daniela López Meléndez, psicóloga general sanitaria
 </h1>

 <p className="mb-6 font-semibold text-marino">Colegiada M-41829</p>
 <p className="mb-7 text-lg leading-relaxed text-texto-2">
 Me especializo en <a className="underline underline-offset-4" href="/tratamientos/terapia-infanto-juvenil">psicología infantil y de adolescentes</a>. También trabajo con adultos y parejas en Chamartín, Madrid, y online.
 </p>
 <a href="/contacto" className="btn btn--primary mb-6" data-event="click_contact_form" data-location="about_hero" data-page="about" data-channel="internal_cta">Consultar disponibilidad</a>
 <div className="mb-7 flex flex-wrap gap-3">
 {["Infanto-juvenil", "Adultos", "Crisis", "Pareja"].map((item) => (
 <span key={item} className={badge}>{item}</span>
 ))}
 </div>
 <p className={`${card} mb-7`}>
 En 2023 trabajé como psicóloga orientadora en intervención en crisis en la Fundación ANAR. En mi consulta atiendo con cita previa.
 </p>
 <div className="grid gap-3 text-texto-2 sm:grid-cols-2">
 <a href={phoneHref} className="flex items-center gap-2 font-semibold hover:text-marino">
 <Phone className="h-4 w-4 text-lavanda-600" />
 {danielaProfile.phone}
 </a>
 <span className="flex items-center gap-2 font-semibold">
 <MapPin className="h-4 w-4 text-lavanda-600" />
 Chamartín, Madrid
 </span>
 </div>
 </div>
 </section>

 <section className="mx-auto grid max-w-[1120px] gap-8 px-4 pb-16 sm:px-6 lg:grid-cols-2 lg:px-8 lg:pb-24">
 <div className={card}>
 <div className="mb-5 flex items-center gap-3">
 <GraduationCap className="h-7 w-7 text-lavanda-600" />
 <h2 className="font-serif text-2xl font-semibold">Formación</h2>
 </div>

 <ul className="grid gap-4">
 {degrees.map((item) => (
 <li key={item.title} className="flex gap-3">
 <span className="mt-0.5 h-fit rounded-full bg-arena px-2.5 py-1 text-xs font-bold text-marino">{item.year}</span>
 <div>
 <p className="font-semibold leading-snug text-marino">{item.title}</p>
 <p className="text-sm text-texto-3">{item.center}</p>
 </div>
 </li>
 ))}
 </ul>

 <div className="mt-6 border-t border-linea pt-5">
 <p className="mb-4 text-xs font-bold uppercase tracking-[0.1em] text-lavanda-600">Formación complementaria</p>
 <ul className="grid gap-3">
 {courses.map((item) => (
 <li key={item.title} className="flex gap-3">
 <span className="mt-0.5 h-fit rounded-full bg-arena px-2.5 py-1 text-xs font-bold text-marino">{item.year}</span>
 <div>
 <p className="font-medium leading-snug text-marino">{item.title}</p>
 <p className="text-sm text-texto-3">{item.center}</p>
 </div>
 </li>
 ))}
 </ul>
 </div>
 </div>

 <div className={card}>
 <p className="mb-3 text-sm font-bold uppercase text-lavanda-600">Trayectoria</p>
 <h2 className="mb-5 font-serif text-2xl font-semibold">Mi enfoque terapéutico</h2>
 <div className="space-y-5 text-lg leading-relaxed text-texto-2">
 <p>En la primera sesión te preguntaré qué ha cambiado últimamente y qué te gustaría que fuera distinto en tu día a día. Podemos empezar con una situación concreta, aunque todavía te cueste ponerle nombre.</p>
 <p>Trabajo desde un enfoque integrador. Adapto las sesiones a tu edad, tus circunstancias y los objetivos que acordemos. Periódicamente revisamos juntos qué te está resultando útil.</p>
 </div>
 </div>
 </section>

 <section className="section-cta border-t border-linea-fuerte px-4 py-[clamp(64px,6vw+32px,120px)] text-center text-crema sm:px-6 lg:px-8">
 <h2 className="mb-6 font-serif text-3xl font-normal text-white text-balance">¿Quieres pedir una primera sesión?</h2>
 <div className="flex flex-col justify-center gap-4 sm:flex-row">
 <a href={whatsappUrl} data-event="click_whatsapp" data-location="about_final_cta" data-page="about" data-channel="whatsapp" className="btn btn--whatsapp">
 <WhatsAppLogo className="h-5 w-5" />
 Pedir primera sesión
 </a>
 <a href="/#reserva" className="btn btn--ghost-inverse">
 Ver precios
 </a>
 </div>
 </section>
 <SiteFooter page="about" />
 </main>
 )
}
