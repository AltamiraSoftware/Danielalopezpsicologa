# Etapa 2: SEO técnico y conversión

## Objetivo

Facilitar solicitudes de sesión por WhatsApp y por el formulario. Una primera
sesión puede seguir explicándose cuando afecta a la tarifa o al proceso, pero
los CTA generales no deben asumir que la persona solicita una primera consulta.

## Cambios incluidos

- Doce URL canónicas conservadas, sin crear nuevas páginas competidoras.
- Metadata, H1 y textos diferenciados por intención para portada, servicios,
  perfil y contacto.
- Datos estructurados `Person`, `MedicalBusiness`, `Service`, `FAQPage`,
  `ContactPage` y `ProfilePage` enlazados mediante identificadores estables.
- Sitemap de URL canónicas y robots que excluye `/api/`.
- Preview con `noindex` y sin GTM. Producción conserva el seguimiento sujeto al
  consentimiento configurado.
- Formularios reducidos a datos de contacto y preferencia. No solicitan motivo
  clínico. El flujo infantojuvenil pide datos del adulto responsable.
- Los botones de WhatsApp comparten un único mensaje sin la especialidad
  visitada. Todos conservan `click_whatsapp`.

## Verificación aplicada

`scripts/check-public-pages.mjs` comprueba localmente las doce rutas, los H1,
metadata, canonical, sitemap, robots, datos estructurados, enlaces y anclas,
las redirecciones y el 404 de tratamientos inexistentes. También se verificó
navegación a 360, 390, 768 y 1366 píxeles.

## Antes de publicar

- Confirmar con Daniela la disponibilidad de respuesta el mismo día, las tarifas
  que se muestran y la descripción de su trayectoria.
- Completar los campos pendientes en los textos legales.
- Hacer un envío de prueba autorizado a la bandeja de contacto y comprobar una
  sola medición de éxito en GTM y GA4.
- Revisar GBP, indexación de `/contacto` y `/quien-soy`, datos de campo y la
  versión final desplegada.

## Límites deliberados

No se han modificado campañas, el contenedor de GTM, Consent Mode, Supabase ni
producción. La conciliación entre `lead_form_success`, `form_submit` y los
eventos históricos corresponde a la capa de medición y se trata en
`feature/marketing-v2`.
