//
//  EdgeGlow.metal
//  Cognify
//
//  The screen-edge glow (docs/cognify-plan.md §7): light round the edges of
//  the screen that says what Cognify is doing. One SwiftUI colorEffect
//  shader, a single pass with no blur: blurring full-screen layers is what
//  makes edge glows expensive, and this needs none.
//
//  For each pixel:
//  - d = its distance in from the screen's rounded edge (points);
//  - beyond 3σ it returns transparent at once, so almost the whole screen
//    costs one comparison;
//  - alpha = intensity · exp(−d / σ), lowered by its own value at 3σ (and
//    rescaled) so it reaches exactly 0 there: cut off as is, the 5% left at
//    3σ showed as a rectangle's outline on a dark wallpaper (seen in the
//    first snapshots);
//  - the colour comes from five stops blended round the screen by the
//    pixel's angle about the centre, turned by `huePhase` (the Swift side
//    advances it with time).
//
//  Used by ScreenEdgeGlowSurface (EdgeGlowOverlayController.swift) through
//  ShaderLibrary. XcodeGen puts this file in the app's Sources, so Xcode
//  compiles it into default.metallib; tools/ui-snapshots compiles it with
//  `xcrun metal` to draw the glow offscreen.
//

#include <metal_stdlib>
using namespace metal;

/// Distance from `position` inward to the edge of a rounded rectangle
/// filling `size` (0 on the edge and outside it). The rounded-box signed
/// distance: negative inside, so its negation is the distance in.
static inline float distanceInFromRoundedEdge(float2 position, float2 size, float cornerRadius) {
    float2 halfSize = size * 0.5;
    float radius = clamp(cornerRadius, 0.0, min(halfSize.x, halfSize.y));
    float2 fromCorner = abs(position - halfSize) - (halfSize - radius);
    float signedDistance = length(max(fromCorner, 0.0)) + min(max(fromCorner.x, fromCorner.y), 0.0) - radius;
    return max(-signedDistance, 0.0);
}

/// The colour `ringPosition` (0..<1) of the way round a ring of five stops,
/// eased between neighbours so no seam shows where they meet.
static inline half3 colorAroundRing(float ringPosition, half4 stop0, half4 stop1, half4 stop2, half4 stop3, half4 stop4) {
    half3 stops[5] = { stop0.rgb, stop1.rgb, stop2.rgb, stop3.rgb, stop4.rgb };
    float scaledPosition = fract(ringPosition) * 5.0;
    int fromIndex = min(int(floor(scaledPosition)), 4);
    int toIndex = (fromIndex + 1) % 5;
    float blend = smoothstep(0.0, 1.0, scaledPosition - float(fromIndex));
    return mix(stops[fromIndex], stops[toIndex], half(blend));
}

/// - position: this pixel, in points from the view's top left (SwiftUI's).
/// - currentColor: the view's own colour here (ignored: the glow replaces it).
/// - size: the view's size in points (the screen).
/// - cornerRadius: the screen's corner radius (0 for a square external display).
/// - sigma: how far in the glow reaches (alpha is 37% of the edge's at d = σ).
/// - intensity: the alpha at the very edge, 0...1.
/// - huePhase: how far the colours have turned (1 = once round the screen).
/// - stop0…stop4: the five colours round the screen.
/// Returns premultiplied colour, as SwiftUI expects.
[[ stitchable ]] half4 cognifyScreenEdgeGlow(
    float2 position,
    half4 currentColor,
    float2 size,
    float cornerRadius,
    float sigma,
    float intensity,
    float huePhase,
    half4 stop0,
    half4 stop1,
    half4 stop2,
    half4 stop3,
    half4 stop4
) {
    float safeSigma = max(sigma, 0.5);
    float distanceIn = distanceInFromRoundedEdge(position, size, cornerRadius);
    if (distanceIn > 3.0 * safeSigma || intensity <= 0.0) {
        return half4(0.0h);
    }
    // exp(−d/σ), shifted to end at 0 at the 3σ cutoff instead of stepping there.
    const float falloffAtCutoff = exp(-3.0);
    float falloff = (exp(-distanceIn / safeSigma) - falloffAtCutoff) / (1.0 - falloffAtCutoff);
    float alpha = clamp(intensity * falloff, 0.0, 1.0);

    // The angle on the screen squashed to a square, so each colour covers a
    // similar stretch of edge on a wide screen instead of crowding the sides.
    float2 halfSize = max(size * 0.5, float2(1.0));
    float2 fromCenter = (position - halfSize) / halfSize;
    float ringPosition = atan2(fromCenter.y, fromCenter.x) / (2.0 * M_PI_F) + 0.5 + huePhase;

    half3 glowColor = colorAroundRing(ringPosition, stop0, stop1, stop2, stop3, stop4);
    return half4(glowColor * half(alpha), half(alpha));
}
