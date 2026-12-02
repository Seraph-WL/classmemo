// Map native host views to DOM events for screen tests. Business screens, navigation,
// permission decisions and SQLite stay real. This host cannot measure native layout.
import React from "react";
export const View = ({
  children,
  accessibilityElementsHidden,
  accessibilityViewIsModal,
  accessibilityRole,
  pointerEvents,
}) => (
  <div
    hidden={accessibilityElementsHidden}
    role={accessibilityViewIsModal ? "dialog" : accessibilityRole}
  >
    {children}
  </div>
);
export const Modal = ({visible, children}) => visible ? <div role="dialog">{children}</div> : null;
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
