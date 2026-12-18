// Ejecutar tras compilar en un servidor local, sin enviar formularios ni cargar scripts.
import assert from "node:assert/strict"
import { JSDOM } from "jsdom"

const origin = new URL(process.argv[2] || "http://localhost:3000")
const canonical = "https://www.danielalopezpsicologa.es"
const preview = process.argv.includes("--preview")
const paths = new Map()
const internal = []
const titles = new Set()
const descriptions = new Set()
const headings = new Set()

async function read(path) {
  const res = await fetch(new URL(path, origin), { redirect: "manual" })
  assert.equal(res.status, 200, path)
  return res.text()
}

const robots = await read("/robots.txt")
assert(robots.includes("Disallow: /api/") && robots.includes(canonical + "/sitemap.xml"))
const xml = new JSDOM(await read("/sitemap.xml"), { contentType: "application/xml" }).window.document
const urls = [...xml.querySelectorAll("loc")].map((node) => node.textContent)
assert.equal(new Set(urls).size, 12)
assert.equal(urls.length, 12)
for (const url of urls) {
  const { pathname, origin: host } = new URL(url)
  assert.equal(host, canonical)
  const html = await read(pathname)
  const doc = new JSDOM(html).window.document
  const get = (selector, attr) => doc.querySelector(selector)?.getAttribute(attr)
  assert.equal(doc.querySelectorAll("h1").length, 1, pathname)
  assert.equal(doc.querySelectorAll('link[rel="canonical"]').length, 1, pathname)
  assert.equal(new URL(get('link[rel="canonical"]', "href")).href, url, pathname)
  const noindex = get('meta[name="robots"]', "content")?.includes("noindex") ?? false
  assert.equal(noindex, preview, pathname)
  assert.equal(html.includes("googletagmanager.com/"), !preview, pathname)
  const heading = doc.querySelector("h1").textContent.trim()
  const description = get('meta[name="description"]', "content")
  assert(doc.title && description && heading, pathname)
  titles.add(doc.title)
  headings.add(heading)
  descriptions.add(description)
  paths.set(pathname, new Set([...doc.querySelectorAll("[id]")].map((el) => el.id)))
  for (const el of doc.querySelectorAll("a[href]")) {
    const link = new URL(el.getAttribute("href"), url)
    if (link.origin === canonical) internal.push([pathname, link])
    if (link.protocol === "tel:") assert(/^tel:\+?\d+$/.test(link.href), pathname)
  }
  const graph = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((node) => {
    const obj = JSON.parse(node.textContent)
    return obj["@graph"] || [obj]
  })
  if (pathname.startsWith("/tratamientos/") || pathname === "/") {
    const id = (type) => graph.find((item) => item["@type"] === type)
    assert.equal(id("Person")["@id"], canonical + "/#daniela")
    assert.equal(id("MedicalBusiness")["@id"], canonical + "/#consulta")
    assert.equal(id("Service").provider["@id"], id("Person")["@id"])
    const faqs = id("FAQPage").mainEntity
    const details = doc.querySelectorAll("#faq details")
    assert.equal(faqs.length, details.length)
    faqs.forEach((faq, i) => {
      assert(details[i].textContent.includes(faq.name), pathname)
      assert(details[i].textContent.includes(faq.acceptedAnswer.text), pathname)
    })
  }
}
for (const set of [titles, headings, descriptions]) assert.equal(set.size, urls.length)
for (const [source, link] of internal) {
  const ids = paths.get(link.pathname)
  assert(ids && (!link.hash || ids.has(link.hash.slice(1))), source + " → " + link.href)
}
assert.equal((await fetch(new URL("/tratamientos/no-existe", origin))).status, 404)
for (const legacy of ["/index", "/index.html", "/tratamientos"]) {
  const res = await fetch(new URL(legacy + "?utm_source=test&gclid=test", origin), { redirect: "manual" })
  assert.equal(res.status, 308)
  const dest = new URL(res.headers.get("location"), origin)
  assert.equal(dest.pathname, "/")
  for (const key of ["utm_source", "gclid"]) assert.equal(dest.searchParams.get(key), "test")
}
console.log(`OK · ${paths.size} páginas · ${internal.length} enlaces internos · sitemap, robots, metadatos, JSON-LD, 404 y redirecciones`)
