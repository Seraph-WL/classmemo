// Map native host views to DOM events for screen tests. Business screens, navigation,
// permission decisions and SQLite stay real. This host cannot measure native layout.
import React from "react";
export function View({children, accessibilityElementsHidden, accessibilityViewIsModal, accessibilityRole,
  onLayout, ref}) {
  const host = React.useRef(null);
  const layout = React.useRef(onLayout);
  layout.current = onLayout;
  React.useImperativeHandle(ref, () => ({
    measureInWindow(callback) {
      const {x,y,width,height} = host.current.getBoundingClientRect();
      callback(x,y,width,height);
    },
    scrollTo({y}) { host.current.scrollTop = y; },
  }), []);
  React.useLayoutEffect(() => {
    if (layout.current) {
      const {top, left, height, width} = host.current.getBoundingClientRect();
      layout.current({nativeEvent: {layout: {y: top, x: left, height, width}}});
    }
  }, []);
  return <div ref={host} data-native-layout={onLayout ? "true" : undefined} hidden={accessibilityElementsHidden}
    role={accessibilityViewIsModal ? "dialog" : accessibilityRole}>{children}</div>;
}
export const Modal = ({visible, children, onRequestClose}) => visible ? (
  <div role="dialog" onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); onRequestClose?.(); }
  }}>{children}</div>
) : null;
export const Text = ({ children }) => <span>{children}</span>;
export const ScrollView = View,
  KeyboardAvoidingView = View,
  Image = () => null,
  ActivityIndicator = () => <progress />;
export const Pressable = ({
  children,
  onPress,
  disabled,
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
}) => (
  <button
    type="button"
    role={accessibilityRole}
    disabled={disabled}
    aria-label={accessibilityLabel}
    aria-selected={accessibilityState?.selected}
    aria-checked={accessibilityState?.checked}
    onClick={onPress}
  >
    {children}
  </button>
);
export function TextInput({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  editable,
  multiline,
}) {
  const Element = multiline ? "textarea" : "input";
  return (
    <Element
      value={value ?? ""}
      onChange={(e) => onChangeText?.(e.target.value)}
      aria-label={accessibilityLabel}
      placeholder={placeholder}
      disabled={editable === false}
    />
  );
}
export function FlatList({
  data,
  keyExtractor,
  ListHeaderComponent,
  ListEmptyComponent,
  ListFooterComponent,
  renderItem,
  onRefresh,
}) {
  return (
    <div>
      {ListHeaderComponent}
      {data.length
        ? data.map((item, index) => (
            <React.Fragment key={keyExtractor(item, index)}>
              {renderItem({ item, index })}
            </React.Fragment>
          ))
        : ListEmptyComponent}
      {ListFooterComponent}
      {onRefresh && <button aria-label="下拉刷新" onClick={onRefresh} />}
    </div>
  );
}
const handlers = new Set();
export const BackHandler = {
  addEventListener(_, handler) {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  },
  back() {
    return [...handlers].reverse().some((handler) => handler());
  },
};
export const Keyboard = {
    visible: false,
    dismiss() { this.visible = false; },
    isVisible() { return this.visible; },
    addListener() { return {remove() {}}; },
  },
  StyleSheet = { create: (v) => v },
  Platform = { OS: "android" },
  Linking = { openSettings: async () => {} };
export const AppState = {
  currentState: "active",
  addEventListener: () => ({ remove() {} }),
};
export const AccessibilityInfo = {
  isReduceMotionEnabled: async () => true,
  addEventListener: () => ({ remove() {} }),
};
export const useColorScheme = () => "dark";
export const Animated = {
    View,
    Value: class {
      setValue() {}
      interpolate() {
        return 1;
      }
    },
  },
  Easing = { bezier: () => {} };
