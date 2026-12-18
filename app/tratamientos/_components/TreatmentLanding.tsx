import Image from "next/image"
import Link from "next/link"
import {
 ArrowRight,
 CalendarDays,
 CheckCircle2,
 HeartHandshake,
 MapPin,
 MessageCircle,
 Send,
 Sparkles,
 Video,
} from "lucide-react"
import { ContactRequestForm } from "@/app/components/ContactRequestForm"
import { SiteFooter } from "@/app/components/SiteFooter"
import { WhatsAppLogo } from "@/app/components/BrandIcons"
import { Header as SiteHeader } from "@/app/components/Header"
import { LocationSection } from "@/app/components/LocationSection"
import { ModalitySection } from "@/app/components/ModalitySection"
import type { Treatment } from "@/app/data/treatments"
import {
 danielaProfile,
 doctoraliaUrl,
 instagramUrl,
 whatsappUrl,
} from "@/app/data/site"

const sectionHero =
 "section-lavanda relative"
const sectionWarm =
 "section-lavanda relative border-t border-linea-fuerte"
const sectionSage =
 "section-salvia relative border-t border-linea-fuerte"
const sectionCta =
 "section-cta relative border-t border-linea-fuerte text-crema"
const cardGlass =
 "rounded-lg border border-linea bg-white p-6 shadow-1"
const cardSoft =
 "rounded-lg border border-linea bg-white p-6 shadow-1 "
const cardDeep =
 "rounded-lg border border-marino bg-marino p-6 text-crema shadow-2"
const badgeGlass =
 "rounded-full border border-linea bg-white px-3 py-2 font-brand text-sm font-medium text-marino shadow-1"

function HeroSection({ treatment }: { treatment: Treatment }) {
 const fee = treatment.slug === "terapia-pareja"
   ? "75 € por sesión de pareja desde la primera visita."
   : treatment.slug === "terapia-infanto-juvenil"
     ? "Antes de fijar la cita te confirmaré la tarifa según quién vaya a asistir."
     : "Primera sesión individual 40 €. Después, 65 € en consulta o 60 € online."

 return (
 <section data-no-reveal className={`${sectionHero} text-marino`}>
 <div className="mx-auto max-w-[1120px] px-4 pb-14 pt-8 sm:px-6 lg:px-8 lg:pb-24 lg:pt-16">
 <div className="mb-5 flex flex-wrap items-center gap-2 text-sm font-semibold text-texto-2">
 <Link href="/" className="transition hover:text-marino">
 Inicio
 </Link>
 <span>/</span>
 <span className="text-marino">{treatment.navLabel}</span>
 </div>

 <div className="grid items-center gap-8 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12">
 <div>
 <div className={`mb-5 inline-flex items-center gap-2 ${badgeGlass}`}>
 <CheckCircle2 className="h-4 w-4" />
 <span>Psicóloga sanitaria · <span className="whitespace-nowrap">Col. {danielaProfile.collegiateNumber}</span></span>
 </div>
 <h1 className="mb-5 max-w-3xl font-serif text-4xl font-semibold leading-[1.04] text-marino text-balance sm:text-5xl lg:text-6xl">
 {treatment.heroTitle}
 </h1>
 <p className="mb-7 max-w-2xl text-lg leading-relaxed text-texto-2 text-pretty sm:text-xl">
 {treatment.heroSubtitle}
 </p>
 <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-4">
 <a
 href={whatsappUrl}
 data-event="click_whatsapp"
 data-location="treatment_hero"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="whatsapp"
 className="btn btn--whatsapp"
 >
 <WhatsAppLogo className="h-5 w-5" />
 Escribir por WhatsApp
 </a>
 <a
 href="#reserva"
 data-event="click_contact_form"
 data-location="treatment_hero"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="internal_cta"
 className="btn btn--secondary"
 >
 <Send className="h-5 w-5" />
 Solicitar primera sesión
 <ArrowRight className="h-4 w-4" />
 </a>
 </div>
 <p className="mb-6 leading-relaxed text-marino">
 {fee}{" "}
 <a href="/#reserva" data-event="click_prices" data-page={`tratamiento_${treatment.slug}`} data-location="treatment_hero" data-channel="internal_cta" className="font-semibold underline underline-offset-4">Ver tarifas</a>
 </p>
 <div className="flex flex-wrap gap-3">
 {treatment.heroBadges.map((badge) => (
 <span key={badge} className={badgeGlass}>
 {badge}
 </span>
 ))}
 </div>
 </div>

 <div>
 <div className="relative overflow-hidden rounded-lg border border-linea bg-white shadow-1">
 <Image
 src={danielaProfile.image}
 alt={`${danielaProfile.name}, ${danielaProfile.role} en Madrid`}
 width={900}
 height={1125}
 priority
 sizes="(min-width: 1024px) 42vw, 100vw"
 className="aspect-[4/5] w-full object-cover object-top"
 />
 <div className="absolute inset-x-4 bottom-4 rounded-lg border border-white/40 bg-white/70 p-4 shadow-1 ">
 <p className="font-serif text-2xl font-semibold text-marino">{danielaProfile.name}</p>
 <p className="mt-1 font-semibold text-texto-2">{danielaProfile.role}</p>
 </div>
 </div>
 </div>
 </div>
 </div>
 </section>
 )
}

function IntroSection({ treatment }: { treatment: Treatment }) {
 return (
 <section className={`${sectionWarm} py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto grid max-w-[1120px] items-start gap-8 px-4 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:px-8">
 <article className={cardGlass}>
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-salvia-600">
 Qué es y cuándo puede ayudarte
 </p>
 <h2 className="mb-5 font-serif text-2xl font-semibold text-marino text-balance sm:text-3xl lg:text-4xl">
 {treatment.introTitle}
 </h2>
 <p className="text-lg leading-relaxed text-texto-2 text-pretty">{treatment.introBody}</p>

 <div className="mt-8 grid gap-3">
 {treatment.introPoints.map((item) => (
 <div key={item} className="flex gap-3 rounded-2xl border border-linea bg-white/38 p-4">
 <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-salvia-600" />
 <p className="leading-relaxed text-marino">{item}</p>
 </div>
 ))}
 </div>
 </article>

 <aside className={cardSoft}>
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-salvia-600">
 Señales frecuentes
 </p>
 <h2 className="mb-5 font-serif text-2xl font-semibold text-marino sm:text-3xl">
 Situaciones que podemos abordar
 </h2>
 <div className="grid gap-3">
 {treatment.symptoms.map((symptom) => (
 <div key={symptom} className="flex gap-3 rounded-2xl bg-white p-4">
 <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-lavanda-600" />
 <p className="text-sm leading-relaxed text-texto-2">{symptom}</p>
 </div>
 ))}
 </div>
 </aside>
 </div>
 </section>
 )
}

function ApproachSection({ treatment }: { treatment: Treatment }) {
 return (
 <section className={`${sectionCta} py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto max-w-[1120px] px-4 sm:px-6 lg:px-8">
 <div className="mx-auto mb-12 max-w-3xl text-center">
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-salvia">
 Enfoque terapéutico
 </p>
 <h2 className="font-serif text-2xl font-semibold text-white text-balance sm:text-3xl lg:text-4xl">
 {treatment.slug === "terapia-infanto-juvenil" ? "Cómo trabajamos con niños y adolescentes" : "Cómo trabajaremos en consulta"}
 </h2>
 </div>

 <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr]">
 <div className="grid gap-4">
 {treatment.approach.map((item, index) => (
 <article key={item.title} className="rounded-[28px] border border-white/16 bg-white/10 p-5 text-white shadow-1 ">
 <div className="flex gap-4">
 <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/12 text-sm font-bold text-lavanda">
 {index + 1}
 </span>
 <div>
 <h3 className="text-lg font-semibold text-white">{item.title}</h3>
 <p className="mt-2 leading-relaxed text-white/78">{item.description}</p>
 </div>
 </div>
 </article>
 ))}
 </div>

 <aside className="rounded-lg border border-white/18 bg-white/10 p-6 text-white shadow-1 sm:p-8">
 <p className="text-xs font-bold uppercase tracking-[0.16em] text-salvia">
 Modalidad
 </p>
 <h3 className="mt-3 font-serif text-3xl font-semibold text-white">
 Presencial en Chamartín y online
 </h3>
 <div className="mt-8 grid gap-5">
 <div className="flex gap-4">
 <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/12">
 <MapPin className="h-5 w-5 text-lavanda" />
 </div>
 <div>
 <h4 className="font-semibold text-white">Sesiones presenciales</h4>
 <p className="mt-2 leading-relaxed text-white/78">{treatment.modality.presencial}</p>
 </div>
 </div>
 <div className="flex gap-4">
 <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/12">
 <Video className="h-5 w-5 text-lavanda" />
 </div>
 <div>
 <h4 className="font-semibold text-white">Sesiones online</h4>
 <p className="mt-2 leading-relaxed text-white/78">{treatment.modality.online}</p>
 </div>
 </div>
 </div>
 </aside>
 </div>
 </div>
 </section>
 )
}

function ProfessionalSection({ treatment }: { treatment: Treatment }) {
 return (
 <section className={`${sectionSage} py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto grid max-w-[1120px] items-center gap-8 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8">
 <div className="overflow-hidden rounded-lg border border-linea bg-white shadow-1">
 <Image
 src={danielaProfile.cardImage}
 alt={`${danielaProfile.name} en su consulta de psicología en Chamartín`}
 width={1600}
 height={2000}
 sizes="(min-width: 1024px) 40vw, 100vw"
 className="aspect-[4/3] w-full object-cover object-center"
 />
 </div>

 <article>
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-salvia-600">
 Profesional
 </p>
 <h2 className="mb-5 font-serif text-2xl font-semibold text-marino text-balance sm:text-3xl lg:text-4xl">
 Tu psicóloga, {danielaProfile.name}
 </h2>
 <p className="text-lg leading-relaxed text-texto-2 text-pretty">{treatment.professionalBlurb}</p>

 <Link href="/quien-soy" className="mt-4 inline-block font-semibold underline underline-offset-4">Mi formación y experiencia</Link>
 <div className="mt-8 grid gap-3 sm:grid-cols-2">
 {danielaProfile.credentials.map((credential) => (
 <div key={credential} className="flex gap-3 rounded-2xl border border-linea bg-white p-4 shadow-1">
 <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-salvia-600" />
 <span className="font-semibold text-marino">{credential}</span>
 </div>
 ))}
 </div>

 <div className="mt-6 grid gap-3 sm:grid-cols-2">
 {treatment.professionalHighlights.map((highlight) => (
 <div key={highlight} className="rounded-2xl border border-linea bg-white p-4 leading-relaxed text-texto-2 shadow-1">
 {highlight}
 </div>
 ))}
 </div>
 </article>
 </div>
 </section>
 )
}

function ContactSection({ treatment }: { treatment: Treatment }) {
 const process = [
 {
 icon: MessageCircle,
 title: "Primer contacto",
 description: "Puedes escribir por WhatsApp o dejar tus datos en el formulario.",
 },
 {
 icon: CalendarDays,
 title: "Orientación inicial",
 description: "Revisamos la disponibilidad y resolvemos tus dudas sobre cómo empezar.",
 },
 {
 icon: HeartHandshake,
 title: "Primera sesión",
 description: "Acordamos el día, la hora y si prefieres la consulta presencial o la videollamada.",
 },
 ]

 return (
 <section id="reserva" className={`${sectionWarm} scroll-mt-24 py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto grid max-w-[1120px] items-start gap-8 px-4 sm:px-6 lg:grid-cols-[1fr_0.95fr] lg:px-8">
 <ContactRequestForm compact page={`tratamiento_${treatment.slug}`} source={`tratamiento_${treatment.slug}`} />

 <aside className={cardDeep}>
 <p className="text-xs font-bold uppercase tracking-[0.16em] text-lavanda">
 Primer paso
 </p>
 <h2 className="mt-3 font-serif text-3xl font-semibold text-white">
 Cómo solicitar una primera sesión
 </h2>
 <p className="mt-4 leading-relaxed text-white/82">
 Te responderé el mismo día para acordar la cita. También puedes consultar el teléfono y la agenda de Doctoralia en la <Link href="/contacto" className="underline underline-offset-4">página de contacto</Link>.
 </p>

 <div className="mt-8 grid gap-4">
 {process.map((item) => (
 <div key={item.title} className="flex gap-4 rounded-2xl border border-white/12 bg-white/10 p-4">
 <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10">
 <item.icon className="h-5 w-5 text-lavanda" />
 </div>
 <div>
 <h3 className="font-semibold text-white">{item.title}</h3>
 <p className="mt-1 text-sm leading-relaxed text-white/74">{item.description}</p>
 </div>
 </div>
 ))}
 </div>

 <div className="mt-8">
 <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/70">
 Tratamientos relacionados
 </p>
 <div className="mt-4 flex flex-wrap gap-3">
 {treatment.relatedTreatments.map((item) => (
 <Link
 key={item.href}
 href={item.href}
 className="btn btn--ghost-inverse btn--sm"
 >
 {item.label}
 <ArrowRight className="h-4 w-4" />
 </Link>
 ))}
 </div>
 </div>
 </aside>
 </div>
 </section>
 )
}

function FaqSection({ treatment }: { treatment: Treatment }) {
 return (
 <section id="faq" className={`${sectionSage} scroll-mt-24 py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
 <div className="mb-10 text-center">
 <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-salvia-600">
 Preguntas frecuentes
 </p>
 <h2 className="font-serif text-2xl font-semibold text-marino sm:text-3xl lg:text-4xl">
 Dudas habituales sobre {treatment.navLabel.toLowerCase()}
 </h2>
 </div>
 <div className="grid gap-4">
 {treatment.faqs.map((item) => (
 <details key={item.question} className={`${cardGlass} group`}>
 <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-lg font-semibold text-marino">
 <span>{item.question}</span>
 <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white shadow-1 transition group-open:rotate-45">
 <Sparkles className="h-5 w-5 text-lavanda-600" />
 </span>
 </summary>
 <p className="mt-4 leading-relaxed text-texto-2">{item.answer}</p>
 </details>
 ))}
 </div>
 </div>
 </section>
 )
}

function FinalCTASection({ treatment }: { treatment: Treatment }) {
 return (
 <section className={`${sectionCta} py-[clamp(64px,6vw+32px,120px)]`}>
 <div className="mx-auto max-w-3xl px-4 text-center sm:px-6 lg:px-8">
 <h2 className="mb-4 font-serif text-2xl font-semibold text-white text-balance sm:text-3xl lg:text-4xl">
 ¿Quieres consultar horarios?
 </h2>
 <p className="mb-8 text-lg leading-relaxed text-white/90 text-pretty">
 Puedes solicitar una cita o resolver tus dudas sobre las sesiones sin compartir información clínica.
 </p>
 <div className="flex flex-col justify-center gap-4 sm:flex-row">
 <a
 href={whatsappUrl}
 data-event="click_whatsapp"
 data-location="treatment_final_cta"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="whatsapp"
 className="btn btn--whatsapp"
 >
 <WhatsAppLogo className="h-6 w-6" />
 Escribir por WhatsApp
 </a>
 <a
 href="#reserva"
 data-event="click_contact_form"
 data-location="treatment_final_cta"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="internal_cta"
 className="btn btn--ghost-inverse"
 >
 Solicitar primera sesión
 <ArrowRight className="h-4 w-4" />
 </a>
 </div>
 </div>
 </section>
 )
}

function MobileStickyBar({ treatment }: { treatment: Treatment }) {
 return (
 <div className="mobile-actions fixed bottom-0 left-0 right-0 z-40 border-t border-linea bg-crema/95 p-3 sm:hidden">
 <div className="flex gap-2">
 <a
 href={whatsappUrl}
 data-event="click_whatsapp"
 data-location="treatment_sticky_mobile"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="whatsapp"
 className="btn btn--whatsapp flex-1"
 >
 <WhatsAppLogo className="h-5 w-5" />
 WhatsApp
 </a>
 <a
 href="#reserva"
 data-event="click_contact_form"
 data-location="treatment_sticky_mobile"
 data-page={`tratamiento_${treatment.slug}`}
 data-channel="internal_cta"
 className="btn btn--primary flex-1"
 >
 Primera sesión
 </a>
 </div>
 </div>
 )
}

export function TreatmentLanding({ treatment }: { treatment: Treatment }) {
 return (
 <>
 <SiteHeader whatsappUrl={whatsappUrl} doctoraliaUrl={doctoraliaUrl} instagramUrl={instagramUrl} />
 <main className="min-h-screen pb-20 sm:pb-0">
 <HeroSection treatment={treatment} />
 <IntroSection treatment={treatment} />
 <ContactSection treatment={treatment} />
 <ApproachSection treatment={treatment} />
 <ProfessionalSection treatment={treatment} />
 <ModalitySection />
 <LocationSection page={`tratamiento_${treatment.slug}`} whatsappHref={whatsappUrl} />
 <FaqSection treatment={treatment} />
 <FinalCTASection treatment={treatment} />
 </main>
 <SiteFooter page="treatment" />
 <MobileStickyBar treatment={treatment} />
 </>
 )
}
