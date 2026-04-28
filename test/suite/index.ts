import * as path from 'path'
import * as fs from 'fs'
import Mocha from 'mocha'

/**
 * Entry point for the test suite — discovers and runs all *.test.js files.
 */
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10000 })
  const testsRoot = path.resolve(__dirname, '.')

  return new Promise((resolve, reject) => {
    try {
      const files = findTestFiles(testsRoot)
      files.forEach(f => mocha.addFile(f))

      mocha.run(failures => {
        if (failures > 0) {
          reject(new Error(`${failures} tests failed`))
        } else {
          resolve()
        }
      })
    } catch (err) {
      reject(err)
    }
  })
}

/**
 * Recursively finds all *.test.js files under a directory.
 */
function findTestFiles(dir: string): string[] {
  const results: string[] = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...findTestFiles(fullPath))
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      results.push(fullPath)
    }
  }

  return results
}
