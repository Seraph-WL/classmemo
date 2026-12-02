import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, type ViewProps } from "react-native";

export function useMotionEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true, changed = false;
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", reduce => {
      changed = true;
      setEnabled(!reduce);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (live && !changed) setEnabled(!reduce);
    }).catch(() => {});
    return () => { live = false; listener.remove(); };
  }, []);
  return enabled;
}

// Animate the incoming surface once. Rerenders, timers and edits keep their position.
export function MotionSurface({ enabled, transitionKey, children, style, ...props }: ViewProps & {
  enabled: boolean; transitionKey: string; children: ReactNode;
}) {
  const [progress] = useState(() => new Animated.Value(1));
  const animatedStyle = useMemo(() => ({
    opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [.65, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [3, 0] }) }],
  }), [progress]);
  const previousKey = useRef<string | undefined>(undefined);
  const inFlight = useRef(false);
  useLayoutEffect(() => {
    const changed = previousKey.current !== transitionKey;
    previousKey.current = transitionKey;
    if (!enabled || !changed) {
      inFlight.current = false;
      progress.setValue(1);
      return;
    }
    if (!inFlight.current) progress.setValue(0);
    inFlight.current = true;
    const animation = Animated.timing(progress, {
      toValue: 1, duration: 155, easing: Easing.bezier(.2,.8,.2,1), useNativeDriver: true,
    });
    let current = true;
    animation.start(({ finished }) => { if (current && finished) inFlight.current = false; });
    return () => { current = false; animation.stop(); };
  }, [enabled, transitionKey, progress]);
  return <Animated.View {...props} style={[style, enabled && animatedStyle]}>{children}</Animated.View>;
}
