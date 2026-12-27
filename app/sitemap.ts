import type { MetadataRoute } from "next"
import { treatmentRoutes } from "./data/treatments"

import { siteUrl } from "./data/site"

const routes = [
  "",
  "/quien-soy",
  "/contacto",
  "/politica-privacidad",
  "/politica-cookies",
  "/aviso-legal",
]

export default function sitemap(): MetadataRoute.Sitemap {
  return [...routes, ...treatmentRoutes].map((route) => ({ url: siteUrl + (route || "/") }))
}
