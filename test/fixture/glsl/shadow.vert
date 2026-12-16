#version 460 core
#extension GL_ARB_shading_language_420pack : require
#define MAX_CASCADES 4
#define TRANSFORM_POINT(m, p) ((m) * vec4((p), 1.0))
#if MAX_CASCADES > 2
#define USE_CASCADE_BLEND 1
#elif MAX_CASCADES == 2
#define USE_CASCADE_BLEND 0
#else
#define USE_CASCADE_BLEND 0
#endif
#pragma optimize(on)
#line 14

precision highp float;

struct BoneWeight {
  ivec4 indices;
  vec4 weights;
};

struct VertexSurface {
  vec3 worldPosition;
  vec3 worldNormal;
  vec2 texCoord;
  BoneWeight skin;
};

layout(location = 0) in vec3 inPosition;
layout(location = 1) in vec3 inNormal;
layout(location = 2) in vec2 inUv;
layout(location = 3) in ivec4 inBoneIds;
layout(location = 4) in vec4 inBoneWeights;

layout(std140, binding = 0) uniform FrameUniforms {
  mat4 viewProjection;
  mat4 cascadeMatrices[MAX_CASCADES];
  vec4 lightDirection;
  uint frameFlags;
} frameData[1];

layout(std430, binding = 1) readonly buffer BonePalette {
  mat4 boneMatrices[];
};

uniform mat4 modelMatrix;
uniform float cascadeSplits[2][2];

invariant gl_Position;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
out vec4 vShadowCoords[MAX_CASCADES];

mat4 buildSkinMatrix(in BoneWeight skin, in uint maxBones) {
  precise mat4 accum = mat4(0.0);
  int count = int(maxBones);
  for (int slot = 0; slot < 4; ++slot) {
    int boneIndex = skin.indices[slot];
    float weight = skin.weights[slot];
    bool valid = boneIndex >= 0 && boneIndex < count && weight > 0.0;
    accum += valid ? boneMatrices[boneIndex] * weight : mat4(0.0);
  }
  return accum;
}

uint extractCascadeMask(uint flags) {
  uint shifted = (flags >> 2u) & 15u;
  uint toggled = shifted ^ 1u;
  return toggled | ((flags << 1u) & 255u);
}

void main() {
  VertexSurface surface;
  surface.skin.indices = inBoneIds;
  surface.skin.weights = inBoneWeights;
  surface.texCoord = inUv;

  uint paletteCount = uint(boneMatrices.length());
  mat4 skinMatrix = paletteCount > 0u ? buildSkinMatrix(surface.skin, paletteCount) : mat4(1.0);
  vec4 localPos = skinMatrix * vec4(inPosition, 1.0);
  vec4 worldPos = modelMatrix * localPos;

  surface.worldPosition = worldPos.xyz;
  surface.worldNormal = normalize(mat3(modelMatrix) * mat3(skinMatrix) * inNormal);

  uint mask = extractCascadeMask(frameData[0].frameFlags);
  int cascadeIndex = 0;
  for (; cascadeIndex < MAX_CASCADES; cascadeIndex++) {
    vec4 projected = frameData[0].cascadeMatrices[cascadeIndex] * worldPos;
    vShadowCoords[cascadeIndex] = ((mask & (1u << uint(cascadeIndex))) != 0u) ? projected : vec4(0.0);
  }

  vWorldPos = surface.worldPosition;
  vWorldNormal = surface.worldNormal;
  vUv = surface.texCoord;
  gl_Position = frameData[0].viewProjection * worldPos;
}
