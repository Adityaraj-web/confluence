// The water's WebGL setup, shared by the home page's river and the swap page's reach.
import { WATER_FRAG } from './water.frag.ts'

export const UNIFORMS = ['uRes', 'uDpr', 'uTop', 'uTime', 'uShare', 'uY0', 'uSea', 'uP', 'uN', 'uTrib', 'uPtr', 'uCalm', 'uIsle'] as const

export function setup(gl: WebGLRenderingContext) {
  gl.getExtension('OES_standard_derivatives')
  const program = gl.createProgram()!
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, source)
    gl.compileShader(s)
    gl.attachShader(program, s)
  }
  shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}')
  shader(gl.FRAGMENT_SHADER, `#extension GL_OES_standard_derivatives : enable\n${WATER_FRAG}`)
  gl.bindAttribLocation(program, 0, 'a')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  return Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, n)])) as
    Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
}

export const gpuName = (gl: WebGLRenderingContext): string => {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}
