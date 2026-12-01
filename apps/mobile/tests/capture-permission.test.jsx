import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCapturePermission } from "../src/ui/capture-permission";

const os = vi.hoisted(() => ({ openSettings: vi.fn(), onChange: vi.fn(), remove: vi.fn() }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Linking: { openSettings: os.openSettings },
  AppState: { addEventListener(type, handler) { os.onChange = handler; return { remove: os.remove }; } },
}));

beforeEach(() => os.openSettings.mockReset());
afterEach(cleanup);

it("requests only on use, preserves the denied attempt and rechecks without capturing after Settings", async () => {
  let status = { granted: false, canAskAgain: true };
  const get = vi.fn(async () => status);
  const request = vi.fn(async () => (status = { granted: false, canAskAgain: false }));
  const { result } = renderHook(() => useCapturePermission("麦克风", get, request));
  expect(get).not.toHaveBeenCalled();
  await act(async () => expect(await result.current.allow()).toBe(false));
  expect(result.current.blocked).toBe(true);
  await act(async () => expect(await result.current.allow()).toBe(false));
  expect(request).toHaveBeenCalledTimes(1);
  await act(() => result.current.openSettings());
  expect(os.openSettings).toHaveBeenCalledOnce();
  act(() => os.onChange("background"));
  status = { granted: true, canAskAgain: true };
  await act(async () => os.onChange("active"));
  await waitFor(() => expect(result.current.denied).toBe(false));
  expect(result.current.hint).toBe("");
  await act(async () => expect(await result.current.allow()).toBe(true));
  expect(request).toHaveBeenCalledTimes(1);
});

it("retains a visible way to recover when the native settings link fails", async () => {
  const get = async () => ({ granted:false, canAskAgain:false });
  const request = vi.fn();
  const { result } = renderHook(() => useCapturePermission("相机", get, request));
  await act(() => result.current.allow());
  os.openSettings.mockRejectedValueOnce(new Error("Settings unavailable"));
  await act(() => result.current.openSettings());
  expect(result.current.hint).toContain("应用信息");
  expect(result.current.hint).toContain("相机");
  expect(result.current.denied).toBe(true);
  expect(request).not.toHaveBeenCalled();
});
