// Creates .dev.vars with a random password the first time the app runs locally.
import { existsSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
if (!existsSync('.dev.vars')) {
  writeFileSync('.dev.vars', `ADMIN_PASSWORD=${randomBytes(9).toString('base64url')}\nSESSION_SECRET=${randomBytes(32).toString('base64url')}\n`)
  console.log('Created .dev.vars. Your My Studio password is inside it.')
}
