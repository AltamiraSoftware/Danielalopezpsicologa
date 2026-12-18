import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { TreatmentLanding } from "@/app/tratamientos/_components/TreatmentLanding"
import { getTreatment, treatments } from "@/app/data/treatments"
import { pageMetadata } from "@/app/data/seo"
import { ProfessionalSchema, provider } from "@/app/components/ProfessionalSchema"
import { siteUrl } from "@/app/data/site"

type PageProps = {
  params: Promise<{
    slug: string
  }>
}

export function generateStaticParams() {
  return treatments.map((treatment) => ({
    slug: treatment.slug,
  }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const treatment = getTreatment(slug)

  if (!treatment) {
    return {}
  }

  return pageMetadata(treatment.path, treatment.metaTitle, treatment.metaDescription)
}

function TreatmentJsonLd({ slug }: { slug: string }) {
  const treatment = getTreatment(slug)

  if (!treatment) {
    return null
  }

  const absoluteUrl = `${siteUrl}${treatment.path}`
  const service = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: treatment.heroTitle,
    description: treatment.metaDescription,
    url: absoluteUrl,
    serviceType: treatment.serviceType,
    areaServed: "Madrid",
    provider,
  }
  const faqPage = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: treatment.faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  }
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Inicio",
        item: `${siteUrl}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: treatment.navLabel,
        item: absoluteUrl,
      },
    ],
  }

  return (
    <>
      {[service, faqPage, breadcrumbs].map((schema, index) => (
        <script key={index} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      ))}
    </>
  )
}

export default async function TreatmentPage({ params }: PageProps) {
  const { slug } = await params
  const treatment = getTreatment(slug)

  if (!treatment) {
    notFound()
  }

  return (
    <>
      <ProfessionalSchema />
      <TreatmentJsonLd slug={slug} />
      <TreatmentLanding treatment={treatment} />
    </>
  )
}
