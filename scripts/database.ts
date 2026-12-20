import { connectLocal, migrateLocal } from '../server/db/local.ts'
import { seedDemo } from '../server/db/seed.ts'

const action = process.argv[2]
if (action !== 'migrate' && action !== 'seed') throw new Error('Expected migrate or seed.')

const { db, close } = connectLocal('development')
try {
  if (action === 'migrate') {
    await migrateLocal(db)
    console.log('Development database migrations applied.')
  } else {
    const created = await seedDemo(db)
    console.log(created ? 'Demo data loaded.' : 'Demo template already exists.')
  }
} finally {
  await close()
}
