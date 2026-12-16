import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const assetName = 'waroftanks-webgl-build.tar.gz'
const bridgeMarker = 'wot:web-client-config'
const assetDownloadUrl = process.env.UNITY_RELEASE_ASSET_URL
const expectedSha256 = process.env.UNITY_BUILD_SHA256
const outputPath =
  process.env.UNITY_BUILD_OUTPUT_PATH ??
  fileURLToPath(new URL('../public/UnityBuild/', import.meta.url))

if (process.env.FETCH_UNITY_BUILD !== '1') {
  console.log(
    'Skipping the Unity build download. Set FETCH_UNITY_BUILD=1 to fetch it.',
  )
  process.exit(0)
}

if (!assetDownloadUrl || !expectedSha256) {
  throw new Error(
    'Set UNITY_RELEASE_ASSET_URL and UNITY_BUILD_SHA256 to fetch the Unity build.',
  )
}

const archiveResponse = await fetch(assetDownloadUrl)
if (!archiveResponse.ok) {
  throw new Error(
    `Unable to download the Unity build (${archiveResponse.status}) from ${assetDownloadUrl}`,
  )
}

const archive = Buffer.from(await archiveResponse.arrayBuffer())
const actualSha256 = createHash('sha256').update(archive).digest('hex')
if (actualSha256 !== expectedSha256) {
  throw new Error(
    `Unity build checksum mismatch: expected ${expectedSha256}, got ${actualSha256}`,
  )
}

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'waroftanks-unity-'))
const archivePath = join(temporaryDirectory, assetName)

try {
  await writeFile(archivePath, archive)
  await rm(outputPath, { recursive: true, force: true })
  await mkdir(outputPath, { recursive: true })

  const extraction = spawnSync('tar', ['-xzf', archivePath, '-C', outputPath], {
    encoding: 'utf8',
  })

  if (extraction.status !== 0) {
    throw new Error(
      `Unable to extract Unity release: ${extraction.stderr || extraction.stdout}`,
    )
  }

  const indexPath = join(outputPath, 'index.html')
  await stat(indexPath)
  await installWebClientBridge(indexPath)
  console.log('Installed the Unity build into public/UnityBuild.')
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true })
}

async function installWebClientBridge(indexPath) {
  let html = await readFile(indexPath, 'utf8')
  const inlineStart = html.match(
    /<script>([\s\S]*?createUnityInstance\([\s\S]*?)<\/script>/,
  )

  if (!inlineStart || !html.includes('</body>')) {
    throw new Error('Unity index.html has an unsupported template shape.')
  }

  // The Content-Security-Policy blocks inline scripts, so the code that starts
  // Unity and the bridge to the React page are served as start.js.
  const startScript = `${inlineStart[1].replace(
    'createUnityInstance(',
    'window.warOfTanksUnityInstancePromise = createUnityInstance(',
  )}
window.addEventListener('message', function (event) {
  if (
    event.origin !== window.location.origin ||
    event.source !== window.parent ||
    !event.data ||
    event.data.type !== '${bridgeMarker}'
  ) return;

  window.warOfTanksUnityInstancePromise.then(function (unityInstance) {
    unityInstance.SendMessage(
      'GameManager',
      'ConfigureWebClient',
      JSON.stringify({
        apiBaseUrl: event.data.apiBaseUrl || '',
        accessToken: event.data.accessToken || ''
      })
    );
  });
});
`

  const styles = `
    <style>
      html, body {
        width: 100%;
        height: 100%;
        margin: 0;
        overflow: hidden;
        background: #0b0e13;
      }

      #unity-canvas {
        display: block;
        width: 100% !important;
        height: 100% !important;
      }
    </style>
  `

  html = html
    .replace(inlineStart[0], '<script src="start.js"></script>')
    .replace('</body>', `${styles}\n  </body>`)

  await writeFile(join(outputPath, 'start.js'), startScript)
  await writeFile(indexPath, html)
}
