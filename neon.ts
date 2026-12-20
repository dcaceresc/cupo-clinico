import { defineConfig } from '@neon/config/v1'

export default defineConfig({
  auth: false,
  // Solo las ramas nuevas de desarrollo caducan a los siete días.
  branch: branch => {
    if (branch.isDefault || branch.exists) return {}
    return { ttl: '7d' }
  },
})
