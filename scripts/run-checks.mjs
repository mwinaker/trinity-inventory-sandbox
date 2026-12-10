import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const renderer = path.join(root, 'server/production-pdf.py')
const args = process.argv.slice(2)
const setup = args.includes('--setup')
const checkOnly = setup || args.includes('--check')

function execute(command, args, env, input) {
  return execFileSync(command, args, {
    env, input, timeout: 45_000, maxBuffer: 32 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}

function checkPdfTools(env) {
  const versions = execute('python3', ['-c',
    'import sys, weasyprint; print("Python " + sys.version.split()[0] + " / WeasyPrint " + weasyprint.__version__)'], env).toString().trim()
  for (const tool of ['pdftotext', 'pdfinfo', 'pdffonts']) execute(tool, ['-v'], env)
  // Check the actual application renderer, including its font and URL-fetcher
  // dependencies. An import-only check misses shared-library and API mismatches.
  const pdf = execute('python3', [renderer], env,
    '<!doctype html><html><body><p>Trinity PDF dependency check</p></body></html>')
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('The PDF renderer returned no PDF.')
  const text = execute('pdftotext', ['-', '-'], env, pdf).toString()
  if (!text.includes('Trinity PDF dependency check')) throw new Error('The generated PDF has no readable text.')
  const fonts = execute('pdffonts', ['-'], env, pdf).toString().trim().split('\n').slice(2)
  if (!fonts.length || !fonts.every(font => /\byes\s+(?:yes|no)\s+(?:yes|no)\s+\d+\s+\d+\s*$/.test(font))) {
    throw new Error('The generated PDF is missing embedded fonts.')
  }
  return versions
}

function errorMessage(error) {
  return (error.stderr?.toString().trim() || error.message || String(error)).slice(-1500)
}

try {
  if (setup) {
    if (process.platform !== 'darwin') {
      throw new Error('Automatic setup is available on macOS. On Linux, install Python, WeasyPrint, fonts, and poppler-utils using the instructions in README.md.')
    }
    execFileSync('brew', ['bundle', 'install', '--no-upgrade', '--file', path.join(root, 'Brewfile')], { stdio: 'inherit' })
  }

  let env = { ...process.env }
  let versions
  try {
    versions = checkPdfTools(env)
  } catch (firstError) {
    if (process.platform !== 'darwin') throw firstError
    // Homebrew installs WeasyPrint in its own Python environment. Merely
    // installing its CLI does not make it importable by macOS's system Python.
    const prefix = execute('brew', ['--prefix'], env).toString().trim()
    const weasyprint = execute('brew', ['--prefix', 'weasyprint'], env).toString().trim()
    env = { ...env, PATH: [path.join(weasyprint, 'libexec/bin'), path.join(prefix, 'bin'), env.PATH || ''].join(path.delimiter) }
    versions = checkPdfTools(env)
  }

  console.log(`PDF tooling ready: ${versions}; PDF text and embedded fonts verified.`)
  if (!checkOnly) {
    const child = spawn(process.execPath, ['--test', ...args], { cwd: root, env, stdio: 'inherit' })
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
    child.on('error', error => { console.error(error.message); process.exitCode = 1 })
    child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1) })
  }
} catch (error) {
  console.error(`PDF test setup is incomplete:\n${errorMessage(error)}`)
  console.error(process.platform === 'darwin'
    ? '\nInstall Homebrew if needed, then run npm run test:setup and npm test. This installs the Brewfile dependencies and selects the Python environment containing WeasyPrint.'
    : '\nInstall Python, WeasyPrint, Liberation fonts and the Poppler command-line tools. See README.md, then run npm run test:check.')
  process.exitCode = 1
}
