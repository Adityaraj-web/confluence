import { chromium } from '@playwright/test'

/** Headless Chromium draws WebGL in software with these. */
export const SOFTWARE_GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
export const launch = () => chromium.launch({ args: SOFTWARE_GL })
export const REFERENCE = new URL('../../docs/design/p3-01-home.html', import.meta.url).href
