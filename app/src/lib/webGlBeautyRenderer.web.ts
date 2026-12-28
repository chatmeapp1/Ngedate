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
uniform float u_skin_bright;
uniform float u_skin_whiten;
uniform float u_sharpness;

// Approximate skin likelihood from RGB chroma. This is deliberately conservative:
// it avoids applying the skin treatment to most dark hair, clothes and backgrounds.
float skinMask(vec3 c) {
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float chroma = hi - lo;
  float redLead = c.r - c.g;
  float greenLead = c.g - c.b;
  float warm = smoothstep(0.015, 0.095, redLead) * smoothstep(0.005, 0.075, greenLead);
  float level = smoothstep(0.12, 0.34, c.r) * (1.0 - smoothstep(0.96, 1.0, hi));
  float saturation = smoothstep(0.035, 0.12, chroma);
  return clamp(warm * level * saturation, 0.0, 1.0);
}
void main() {
  vec4 base = texture2D(u_video, v_uv);
  vec4 overlay = texture2D(u_makeup, v_uv);
  vec3 color = base.rgb;

  // 5x5 bilateral skin smoothing. Spatial falloff reduces noise while
  // luminance/chroma similarity protects eyes, brows, lips and hair boundaries.
  float centerY = dot(color, vec3(0.299, 0.587, 0.114));
  vec3 sum = color * 2.0;
  float weight = 2.0;
  for (int x = -2; x <= 2; x++) {
    for (int y = -2; y <= 2; y++) {
      if (x == 0 && y == 0) continue;
      vec2 offset = vec2(float(x), float(y));
      vec3 sampleColor = texture2D(
        u_video,
        v_uv + offset * u_texel
      ).rgb;
      float sampleY = dot(sampleColor, vec3(0.299, 0.587, 0.114));
      float lumaDiff = abs(sampleY - centerY);
      float colorDiff = length(sampleColor - color);
      float distance2 = dot(offset, offset);
      float spatial = exp(-distance2 * 0.28);
      float edge = exp(-lumaDiff * 18.0 - colorDiff * 5.0);
      float w = spatial * edge;
      sum += sampleColor * w;
      weight += w;
    }
  }
  vec3 soft = sum / max(weight, 0.001);
  float skin = skinMask(color);
  // Feather the mask to avoid a visible treatment boundary.
  float skinBlend = smoothstep(0.08, 0.72, skin);
  float smoothAmount = clamp(u_smooth, 0.0, 1.0);
  color = mix(color, soft, smoothAmount * skinBlend);
  color += vec3(u_skin_bright * 0.22 * skin);
  float skinLuma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float whitening = u_skin_whiten * (1.0 - skinLuma) * 0.10;
  color += vec3(whitening) * skin;
  color += (base.rgb - soft) * u_sharpness * skin;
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
      skinBright: gl.getUniformLocation(program, 'u_skin_bright'),
      skinWhiten: gl.getUniformLocation(program, 'u_skin_whiten'),
      sharpness: gl.getUniformLocation(program, 'u_sharpness'),
    };
    this.videoTexture = createTexture(gl);
    this.makeupTexture = createTexture(gl);
    gl.uniform1i(this.uniforms.video, 0);
    gl.uniform1i(this.uniforms.makeup, 1);
  }

  render(base: HTMLCanvasElement, makeup: HTMLCanvasElement, look: BeautyLook, enabled: boolean, adjustments?: { smooth: number; bright: number; whiten: number; sharp: number }) {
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

    const looks: Record<BeautyLook, [number, number, number, number, number, number]> = {
      original: [1, 1, 1, 0, 0, 0],
      // Gentle, edge-aware smoothing is limited by the shader's skin mask.
      natural: [1.015, 1.015, 1, 0, 0.82, 0],
      // Brighten skin selectively instead of washing out the whole frame.
      bright: [1.025, 1.02, 1, 0, 0.28, 0.105],
      tokyo: [1.04, 1.08, 1, -0.01, 0.35, 0.035],
      'makeup-natural': [1.015, 1.015, 1, 0, 0.35, 0],
      'makeup-peach': [1.02, 1.04, 1, 0.012, 0.35, 0],
      'makeup-pink': [1.015, 1.04, 1, -0.012, 0.35, 0],
      'makeup-glam': [1.015, 1.05, 1, 0, 0.42, 0],
    };
    const values = enabled ? looks[look] : looks.original;
    gl.uniform2f(this.uniforms.texel, 1 / this.canvas.width, 1 / this.canvas.height);
    gl.uniform1f(this.uniforms.smooth, enabled ? (adjustments?.smooth ?? values[4]) : 0);
    gl.uniform1f(this.uniforms.skinBright, enabled ? (adjustments?.bright ?? values[5]) : 0);
    gl.uniform1f(this.uniforms.skinWhiten, enabled ? (adjustments?.whiten ?? 0) : 0);
    gl.uniform1f(this.uniforms.sharpness, enabled ? (adjustments?.sharp ?? 0.12) : 0);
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
