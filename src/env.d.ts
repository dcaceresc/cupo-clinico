declare namespace App {
  interface Locals {
    workspace: string | null
  }
}

// Astro inyecta aquí la inicialización de React para el servidor de desarrollo.
declare module 'astro:scripts/before-hydration.js'
