type BeautyLook = 'original' | 'natural' | 'bright' | 'tokyo' | 'makeup-natural' | 'makeup-peach' | 'makeup-pink' | 'makeup-glam';

const VERTEX = `
attribute vec2 a_position;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_video;
uniform sampler2D u_makeup;
uniform float u_brightness;
uniform float u_saturation;
uniform float u_contrast;
uniform float u_hue;
uniform vec2 u_texel;
uniform float u_smooth;
void main() {
  vec4 base = texture2D(u_video, v_uv);
  vec4 overlay = texture2D(u_makeup, v_uv);
  vec3 color = base.rgb;
  // Very light GPU softening reduces harsh camera texture without makeup stickers.
  vec3 soft = (
    texture2D(u_video, v_uv + vec2(u_texel.x, 0.0)).rgb +
    texture2D(u_video, v_uv - vec2(u_texel.x, 0.0)).rgb +
    texture2D(u_video, v_uv + vec2(0.0, u_texel.y)).rgb +
    texture2D(u_video, v_uv - vec2(0.0, u_texel.y)).rgb
  ) * 0.25;
  color = mix(color, soft, u_smooth);
  float angle = u_hue * 3.14159265;
  float s = sin(angle);
  float c = cos(angle);
  mat3 hue = mat3(
    0.299 + 0.701*c + 0.168*s, 0.587 - 0.587*c + 0.330*s, 0.114 - 0.114*c - 0.497*s,
    0.299 - 0.299*c - 0.328*s, 0.587 + 0.413*c + 0.035*s, 0.114 - 0.114*c + 0.292*s,
    0.299 - 0.300*c + 1.250*s, 0.587 - 0.588*c - 1.050*s, 0.114 + 0.886*c - 0.203*s
  );
  color = hue * color;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(luma), color, u_saturation);
  color = (color - 0.5) * u_contrast + 0.5;
  color *= u_brightness;
  color = clamp(color, 0.0, 1.0);
  gl_FragColor = vec4(mix(color, overlay.rgb, overlay.a), 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL gagal membuat shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'Shader tidak dapat dikompilasi.';
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function createTexture(gl: WebGLRenderingContext) {
  const texture = gl.createTexture();
  if (!texture) throw new Error('WebGL gagal membuat texture.');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** GPU compositor: blends the camera frame and transparent face-makeup layer. */
export class WebGlBeautyRenderer {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private videoTexture: WebGLTexture;
  private makeupTexture: WebGLTexture;
  private position: number;
  private uv: number;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL tidak tersedia untuk renderer Beauty.');
    this.gl = gl;
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!program) throw new Error('WebGL gagal membuat program Beauty.');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'Program WebGL Beauty gagal ditautkan.');
    }
    this.program = program;
    gl.useProgram(program);
    const vertices = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error('WebGL gagal membuat buffer.');
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    this.position = gl.getAttribLocation(program, 'a_position');
    this.uv = gl.getAttribLocation(program, 'a_uv');
    gl.enableVertexAttribArray(this.position);
    gl.vertexAttribPointer(this.position, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(this.uv);
    gl.vertexAttribPointer(this.uv, 2, gl.FLOAT, false, 16, 8);
    this.uniforms = {
      video: gl.getUniformLocation(program, 'u_video'),
      makeup: gl.getUniformLocation(program, 'u_makeup'),
      brightness: gl.getUniformLocation(program, 'u_brightness'),
      saturation: gl.getUniformLocation(program, 'u_saturation'),
      contrast: gl.getUniformLocation(program, 'u_contrast'),
      hue: gl.getUniformLocation(program, 'u_hue'),
      texel: gl.getUniformLocation(program, 'u_texel'),
      smooth: gl.getUniformLocation(program, 'u_smooth'),
    };
    this.videoTexture = createTexture(gl);
    this.makeupTexture = createTexture(gl);
    gl.uniform1i(this.uniforms.video, 0);
    gl.uniform1i(this.uniforms.makeup, 1);
  }

  render(base: HTMLCanvasElement, makeup: HTMLCanvasElement, look: BeautyLook, enabled: boolean) {
    const gl = this.gl;
    if (this.canvas.width < 2 || this.canvas.height < 2) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, base);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.makeupTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, makeup);

    const looks: Record<BeautyLook, [number, number, number, number]> = {
      original: [1, 1, 1, 0],
      natural: [1.045, 1.035, 0.99, 0],
      bright: [1.12, 1.08, 0.97, 0],
      tokyo: [1.06, 1.2, 1.02, -0.025],
      'makeup-natural': [1.025, 1.035, 0.995, 0],
      'makeup-peach': [1.035, 1.07, 0.99, 0.012],
      'makeup-pink': [1.025, 1.08, 0.99, -0.012],
      'makeup-glam': [1.02, 1.1, 1.035, 0],
    };
    const values = enabled ? looks[look] : looks.original;
    gl.uniform2f(this.uniforms.texel, 1 / this.canvas.width, 1 / this.canvas.height);
    gl.uniform1f(this.uniforms.smooth, enabled && look !== 'original' ? 0.14 : 0);
    gl.uniform1f(this.uniforms.brightness, values[0]);
    gl.uniform1f(this.uniforms.saturation, values[1]);
    gl.uniform1f(this.uniforms.contrast, values[2]);
    gl.uniform1f(this.uniforms.hue, values[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteTexture(this.videoTexture);
    gl.deleteTexture(this.makeupTexture);
    gl.deleteProgram(this.program);
  }
}
