import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import { Glyph } from "./glyph";
import { withAlpha } from "./theme-tokens";
import { formatWaitDuration } from "../wait-details";

const useNativeDriver = Platform.OS !== "web";

function prefersReducedMotion(): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined" || !window.matchMedia) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface AnimatedHourglassProps {
  size?: number;
  color: string;
  /** Runs the hold-and-flip loop while active; rests upright when false. */
  active?: boolean;
}

/**
 * Hourglass header glyph that flips 180° between sand-draining pauses while a
 * `wait` call is in flight. Uses React Native `Animated` so it runs identically
 * on web, iOS, and Android.
 */
export function AnimatedHourglass({ size = 13, color, active = true }: AnimatedHourglassProps) {
  const angle = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active || prefersReducedMotion()) {
      angle.setValue(0);
      opacity.setValue(1);
      return;
    }

    const cycle = Animated.loop(
      Animated.sequence([
        // Pause upright while sand trickles, with a gentle breath.
        Animated.timing(opacity, {
          toValue: 0.65,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
        // Smooth 180° flip.
        Animated.timing(angle, {
          toValue: 0.5,
          duration: 460,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver,
        }),
        // Pause inverted while sand trickles again.
        Animated.timing(opacity, {
          toValue: 0.65,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver,
        }),
        // Complete the full turn back to 360° (visually upright) and reset.
        Animated.timing(angle, {
          toValue: 1,
          duration: 460,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(angle, {
          toValue: 0,
          duration: 0,
          useNativeDriver,
        }),
      ]),
    );

    cycle.start();
    return () => {
      cycle.stop();
    };
  }, [active, angle, opacity]);

  const rotate = angle.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: ["0deg", "180deg", "360deg"],
  });

  return (
    <Animated.View style={{ opacity, transform: [{ rotate }] }}>
      <Glyph name="Hourglass" size={size} color={color} />
    </Animated.View>
  );
}

interface HourglassSandVisualProps {
  color: string;
  size?: number;
  active?: boolean;
}

/**
 * Pure React Native animated hourglass with draining top sand, trickling waist
 * stream, filling bottom mound, and a 180° flip between cycles.
 */
export function HourglassSandVisual({
  color,
  size = 24,
  active = true,
}: HourglassSandVisualProps) {
  const drain = useRef(new Animated.Value(0)).current;
  const flip = useRef(new Animated.Value(0)).current;
  const stream = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active || prefersReducedMotion()) {
      drain.setValue(0.35);
      flip.setValue(0);
      stream.setValue(0);
      return;
    }

    const cycle = Animated.loop(
      Animated.sequence([
        // Drain sand from top bulb to bottom bulb while stream falls.
        Animated.parallel([
          Animated.timing(drain, {
            toValue: 1,
            duration: 1900,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver,
          }),
          Animated.sequence([
            Animated.timing(stream, {
              toValue: 1,
              duration: 240,
              useNativeDriver,
            }),
            Animated.delay(1420),
            Animated.timing(stream, {
              toValue: 0,
              duration: 240,
              useNativeDriver,
            }),
          ]),
        ]),
        // Flip the hourglass 180°.
        Animated.timing(flip, {
          toValue: 1,
          duration: 480,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver,
        }),
        // Reset seamlessly for the next drain cycle.
        Animated.parallel([
          Animated.timing(drain, { toValue: 0, duration: 0, useNativeDriver }),
          Animated.timing(flip, { toValue: 0, duration: 0, useNativeDriver }),
        ]),
      ]),
    );

    cycle.start();
    return () => {
      cycle.stop();
    };
  }, [active, drain, flip, stream]);

  const rotate = flip.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "180deg"],
  });

  const topSandScale = drain.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.05],
  });
  const topSandTranslateY = drain.interpolate({
    inputRange: [0, 1],
    outputRange: [0, size * 0.14],
  });

  const bottomSandScale = drain.interpolate({
    inputRange: [0, 1],
    outputRange: [0.05, 1],
  });
  const bottomSandTranslateY = drain.interpolate({
    inputRange: [0, 1],
    outputRange: [size * 0.14, 0],
  });

  const haloSize = size + 10;
  const frameWidth = Math.round(size * 0.66);
  const bulbHeight = Math.round(size * 0.34);
  const bulbWidth = Math.round(size * 0.52);
  const capHeight = 2;
  const glassBorder = withAlpha(color, 0.45);
  const glassFill = withAlpha(color, 0.08);
  const sandColor = withAlpha(color, 0.88);

  return (
    <View
      style={{
        width: haloSize,
        height: haloSize,
        borderRadius: haloSize / 2,
        backgroundColor: withAlpha(color, 0.11),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View
        style={{
          width: frameWidth,
          height: size,
          alignItems: "center",
          justifyContent: "center",
          transform: [{ rotate }],
        }}
      >
        {/* Top cap */}
        <View
          style={{
            width: frameWidth,
            height: capHeight,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />

        {/* Upper bulb */}
        <View
          style={{
            width: bulbWidth,
            height: bulbHeight,
            borderLeftWidth: 1.5,
            borderRightWidth: 1.5,
            borderBottomWidth: 1.2,
            borderColor: glassBorder,
            backgroundColor: glassFill,
            borderBottomLeftRadius: bulbWidth * 0.45,
            borderBottomRightRadius: bulbWidth * 0.45,
            overflow: "hidden",
            justifyContent: "flex-end",
            alignItems: "center",
          }}
        >
          <Animated.View
            style={{
              width: "100%",
              height: "82%",
              backgroundColor: sandColor,
              transform: [{ translateY: topSandTranslateY }, { scaleY: topSandScale }],
            }}
          />
        </View>

        {/* Waist with falling sand stream */}
        <View
          style={{
            width: 3,
            height: 2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Animated.View
            style={{
              width: 1.5,
              height: bulbHeight * 0.9,
              borderRadius: 1,
              backgroundColor: color,
              opacity: stream,
              position: "absolute",
              top: 0,
            }}
          />
        </View>

        {/* Lower bulb */}
        <View
          style={{
            width: bulbWidth,
            height: bulbHeight,
            borderLeftWidth: 1.5,
            borderRightWidth: 1.5,
            borderTopWidth: 1.2,
            borderColor: glassBorder,
            backgroundColor: glassFill,
            borderTopLeftRadius: bulbWidth * 0.45,
            borderTopRightRadius: bulbWidth * 0.45,
            overflow: "hidden",
            justifyContent: "flex-end",
            alignItems: "center",
          }}
        >
          <Animated.View
            style={{
              width: "100%",
              height: "82%",
              backgroundColor: sandColor,
              transform: [{ translateY: bottomSandTranslateY }, { scaleY: bottomSandScale }],
            }}
          />
        </View>

        {/* Bottom cap */}
        <View
          style={{
            width: frameWidth,
            height: capHeight,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
      </Animated.View>
    </View>
  );
}

/**
 * Live elapsed clock for running `wait` and `eval` panels. Ticks once per
 * second while `active` is true, anchored on `startedAt` when supplied so
 * re-renders never reset the counter.
 */
export function useElapsedLabel(active: boolean, startedAt?: number): string | undefined {
  const originRef = useRef<number>(startedAt ?? Date.now());
  if (startedAt !== undefined && startedAt > 0 && startedAt < originRef.current) {
    originRef.current = startedAt;
  }

  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [active]);

  if (!active) return undefined;
  const elapsedMs = Math.max(0, now - originRef.current);
  if (elapsedMs < 1000) return "0s";
  return formatWaitDuration(elapsedMs);
}
