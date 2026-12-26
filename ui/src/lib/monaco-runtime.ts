type ReactMonacoModule = typeof import('@monaco-editor/react')
type MonacoApi = typeof import('monaco-editor/esm/vs/editor/editor.api.js')

let monacoSetupPromise: Promise<ReactMonacoModule> | null = null
let loadedMonacoApi: MonacoApi | null = null

export function remeasureMonacoFonts() {
  loadedMonacoApi?.editor.remeasureFonts()
}

export function configureMonaco(): Promise<ReactMonacoModule> {
  monacoSetupPromise ??= loadMonaco().catch((error) => {
    monacoSetupPromise = null
    throw error
  })
  return monacoSetupPromise
}

async function loadMonaco(): Promise<ReactMonacoModule> {
  const [reactMonaco, monacoApi, , workerModule] = await Promise.all([
    import('@monaco-editor/react'),
    import('monaco-editor/esm/vs/editor/editor.api.js'),
    import('monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution.js'),
    import('monaco-editor/esm/vs/editor/editor.worker?worker'),
  ])

  self.MonacoEnvironment = {
    getWorker: () => new workerModule.default(),
  }

  loadedMonacoApi = monacoApi as MonacoApi
  reactMonaco.loader.config({
    monaco: loadedMonacoApi,
  })

  return reactMonaco
}
