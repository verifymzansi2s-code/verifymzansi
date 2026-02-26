import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

// Dynamic import so mocks are set first
const { useMediaUpload } = await import("@/hooks/use-media-upload");

describe("useMediaUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should start in idle state", () => {
    const { result } = renderHook(() => useMediaUpload());
    expect(result.current.isUploading).toBe(false);
    expect(result.current.progress).toBe(0);
    expect(result.current.error).toBeNull();
    expect(result.current.url).toBeNull();
  });

  it("should validate file size", () => {
    const { result } = renderHook(() => useMediaUpload({ maxSizeMB: 1 }));
    const bigFile = new File(["x".repeat(2 * 1024 * 1024)], "big.jpg", {
      type: "image/jpeg",
    });
    const error = result.current.validate(bigFile);
    expect(error).toBeTruthy();
    expect(error).toMatch(/size/i);
  });

  it("should validate file type", () => {
    const { result } = renderHook(() =>
      useMediaUpload({ allowedTypes: ["image/png"] })
    );
    const jpgFile = new File(["data"], "photo.jpg", { type: "image/jpeg" });
    const error = result.current.validate(jpgFile);
    expect(error).toBeTruthy();
    expect(error).toMatch(/type/i);
  });

  it("should upload successfully", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ url: "https://r2.example.com/file.jpg" }),
    });

    const { result } = renderHook(() => useMediaUpload());
    const file = new File(["data"], "photo.jpg", { type: "image/jpeg" });

    let uploadResult: string | null = null;
    await act(async () => {
      uploadResult = await result.current.upload(file);
    });

    expect(uploadResult).toBe("https://r2.example.com/file.jpg");
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/media/upload",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("should handle upload failure", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: () => Promise.resolve({ error: "Upload failed" }),
    });

    const { result } = renderHook(() => useMediaUpload());
    const file = new File(["data"], "photo.jpg", { type: "image/jpeg" });

    let uploadResult: string | null = null;
    await act(async () => {
      uploadResult = await result.current.upload(file);
    });

    expect(uploadResult).toBeNull();
    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });
  });

  it("should reset state", async () => {
    const { result } = renderHook(() => useMediaUpload());

    act(() => {
      result.current.reset();
    });

    expect(result.current.isUploading).toBe(false);
    expect(result.current.progress).toBe(0);
    expect(result.current.error).toBeNull();
    expect(result.current.url).toBeNull();
  });
});
