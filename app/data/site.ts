export const siteUrl = "https://www.danielalopezpsicologa.es"

const phone = "+34 614 412 183"
export const phoneNumber = phone.replaceAll(" ", "")
export const phoneHref = `tel:${phoneNumber}`

export const whatsappMessage =
  "Hola Daniela, he visto tu página y me gustaría pedir información para solicitar una sesión."
export const whatsappUrl = `https://wa.me/${phoneNumber.slice(1)}?text=${encodeURIComponent(whatsappMessage)}`
export const doctoraliaUrl = "https://www.doctoralia.es/daniela-lopez-melendez/psicologo/madrid"
export const instagramUrl = "https://www.instagram.com/psico.danilopez/"
export const linkedinUrl = "https://es.linkedin.com/in/daniela-l%C3%B3pez-mel%C3%A9ndez-ab0400316"

export const streetAddress = "C. de Marcenado, 14, Despacho 2"
export const postalCode = "28002"
export const address = `${streetAddress}, Chamartín, ${postalCode} Madrid`
export const mapQuery = encodeURIComponent(address)

export const danielaProfile = {
  name: "Daniela López Meléndez",
  role: "Psicóloga General Sanitaria",
  collegiateNumber: "M-41829",
  phone,
  image: "/daniela-lopez-psicologa-sanitaria-madrid.webp",
  cardImage: "/consulta-psicologia-chamartin-daniela-lopez.webp",
  credentials: [
    "Psicóloga General Sanitaria colegiada M-41829",
    "Especializada en población infanto-juvenil",
    "Atención a adultos, adolescentes, parejas y familias",
    "Consulta presencial en Chamartín y online",
  ],
  chips: ["Adultos", "Adolescentes", "Pareja", "Familia"],
}
