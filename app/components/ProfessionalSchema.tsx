import { danielaProfile, doctoraliaUrl, instagramUrl, linkedinUrl, phoneNumber, siteUrl, streetAddress, postalCode } from "../data/site"

export const provider = { "@id": `${siteUrl}/#daniela` }
const practice = { "@id": `${siteUrl}/#consulta` }

export function ProfessionalSchema({ page }: { page?: "contacto" | "quien-soy" }) {
  const person = {
    ...provider,
    "@type": "Person",
    name: danielaProfile.name,
    jobTitle: danielaProfile.role,
    identifier: danielaProfile.collegiateNumber,
    telephone: phoneNumber,
    image: siteUrl + danielaProfile.image,
    url: siteUrl + "/quien-soy",
    sameAs: [doctoraliaUrl, instagramUrl, linkedinUrl],
    workLocation: practice,
  }
  const business = {
    ...practice,
    "@type": "MedicalBusiness",
    name: "Daniela López Psicóloga",
    url: siteUrl + "/",
    image: siteUrl + danielaProfile.cardImage,
    telephone: phoneNumber,
    priceRange: "40 € – 75 €",
    address: {
      "@type": "PostalAddress",
      streetAddress,
      postalCode,
      addressLocality: "Madrid",
      addressCountry: "ES",
    },
  }
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      person,
      business,
      ...(page ? [{
        "@type": page === "contacto" ? "ContactPage" : "ProfilePage",
        url: siteUrl + "/" + page,
        mainEntity: page === "contacto" ? practice : provider,
      }] : []),
    ],
  }

  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(graph).replace(/</g, "\\u003c") }} />
}
