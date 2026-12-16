#version 300 es
#extension GL_OES_standard_derivatives : enable
#define PI 3.14159265359
#define SATURATE(x) clamp((x), 0.0, 1.0)
#undef TEMP_DEBUG_FLAG
precision highp float;
precision mediump int;

// Physically based Cook-Torrance BRDF fragment shader.
struct PointLight {
  vec3 position;
  vec3 radiance;
  float radius;
};

struct MaterialParams {
  vec3 albedo;
  float metallic;
  float roughness;
  float ambientOcclusion;
};

layout(std140) uniform SceneLighting {
  vec3 cameraPosition;
  int lightCount;
  int debugChannel;
  PointLight lights[4];
} lighting;

uniform sampler2D albedoTexture;
uniform sampler2D metallicRoughnessTexture;
uniform float alphaCutoff;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

out vec4 fragColor;

/* GGX normal distribution function */
float distributionGGX(vec3 normal, vec3 halfVec, float roughness) {
  float alpha = roughness * roughness;
  float alphaSq = alpha * alpha;
  float nDotH = max(dot(normal, halfVec), 0.0);
  float denom = nDotH * nDotH * (alphaSq - 1.0) + 1.0;
  return alphaSq / max(PI * denom * denom, 0.0001);
}

float geometrySchlickGGX(float nDotV, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return nDotV / (nDotV * (1.0 - k) + k);
}

float geometrySmith(vec3 normal, vec3 viewDir, vec3 lightDir, float roughness) {
  float nDotV = max(dot(normal, viewDir), 0.0);
  float nDotL = max(dot(normal, lightDir), 0.0);
  return geometrySchlickGGX(nDotV, roughness) * geometrySchlickGGX(nDotL, roughness);
}

vec3 fresnelSchlick(float cosTheta, vec3 baseReflectivity) {
  float factor = pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
  return baseReflectivity + (1.0 - baseReflectivity) * factor;
}

vec3 evaluatePointLight(PointLight light, MaterialParams material, vec3 worldPos, vec3 normal, vec3 viewDir) {
  vec3 offset = light.position - worldPos;
  float distSq = dot(offset, offset);
  float attenuation = 1.0 / max(distSq, 0.01);
  vec3 lightDir = normalize(offset);
  vec3 halfVec = normalize(viewDir + lightDir);

  vec3 f0 = mix(vec3(0.04), material.albedo, material.metallic);
  float ndf = distributionGGX(normal, halfVec, material.roughness);
  float geom = geometrySmith(normal, viewDir, lightDir, material.roughness);
  vec3 fresnel = fresnelSchlick(max(dot(halfVec, viewDir), 0.0), f0);

  vec3 specular = (ndf * geom * fresnel) / max(4.0 * max(dot(normal, viewDir), 0.0) * max(dot(normal, lightDir), 0.0), 0.0001);
  vec3 kD = (vec3(1.0) - fresnel) * (1.0 - material.metallic);
  float nDotL = max(dot(normal, lightDir), 0.0);
  return (kD * material.albedo / PI + specular) * light.radiance * attenuation * nDotL;
}

void main() {
  vec4 baseSample = texture(albedoTexture, vUv);
  if (baseSample.a < alphaCutoff) {
    discard;
  }

  vec4 mrSample = texture(metallicRoughnessTexture, vUv);
  MaterialParams material;
  material.albedo = baseSample.rgb;
  material.metallic = mrSample.b;
  material.roughness = clamp(mrSample.g, 0.04, 1.0);
  material.ambientOcclusion = mrSample.r;

  vec3 normal = normalize(vWorldNormal);
  vec3 viewDir = normalize(lighting.cameraPosition - vWorldPos);
  vec3 radianceSum = vec3(0.0);

  for (int index = 0; index < lighting.lightCount; index++) {
    if (index >= 4) {
      break;
    }
    if (lighting.lights[index].radius <= 0.0) {
      continue;
    }
    radianceSum += evaluatePointLight(lighting.lights[index], material, vWorldPos, normal, viewDir);
  }

  int toneSteps = 0;
  do {
    toneSteps++;
  } while (toneSteps < 1);

  int verifyCount = 1;
  while (verifyCount > 0) {
    --verifyCount;
  }

  vec3 ambient = vec3(0.03) * material.albedo * material.ambientOcclusion;
  vec3 color = ambient + radianceSum;
  color = color / (color + vec3(1.0));

  switch (lighting.debugChannel) {
    case 1:
      fragColor = vec4(normal * 0.5 + 0.5, 1.0);
      break;
    case 2:
      fragColor = vec4(vec3(material.roughness), 1.0);
      break;
    default:
      fragColor = vec4(color, baseSample.a);
      break;
  }
}
