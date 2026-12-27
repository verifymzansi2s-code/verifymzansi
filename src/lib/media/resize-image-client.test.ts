/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { resizeImageClient } from "./resize-image-client";

describe("resizeImageClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("skips non-image files and already-small images without decoding", async () => {
    const createBitmap = vi.fn();
    vi.stubGlobal("createImageBitmap", createBitmap);

    const pdf = new File([new Uint8Array(600_000)], "doc.pdf", { type: "application/pdf" });
    expect(await resizeImageClient(pdf, { maxEdge: 1920, quality: 0.86 })).toEqual({
      file: pdf,
      resized: false,
    });

    const small = new File([new Uint8Array(100_000)], "tiny.jpg", { type: "image/jpeg" });
    expect(await resizeImageClient(small, { maxEdge: 1920, quality: 0.86 })).toEqual({
      file: small,
      resized: false,
    });

    expect(createBitmap).not.toHaveBeenCalled();
  });

  it("returns original file cleanly when createImageBitmap is unavailable", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const big = new File([new Uint8Array(2_000_000)], "photo.jpg", { type: "image/jpeg" });
    expect(await resizeImageClient(big, { maxEdge: 1920, quality: 0.86 })).toEqual({
      file: big,
      resized: false,
    });
  });

  it("downscales oversized phone photos via OffscreenCanvas and always closes the bitmap", async () => {
    const close = vi.fn();
    const drawImage = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 4032, height: 3024, close })
    );

    const createdCanvases: Array<{ width: number; height: number }> = [];
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        createdCanvases.push(this);
      }
      getContext() {
        return { drawImage };
      }
      async convertToBlob({ type }: { type: string }) {
        return new Blob([new Uint8Array(220_000)], { type });
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

    const raw = new File([new Uint8Array(6_500_000)], "IMG_0042.JPG", { type: "image/jpeg" });
    const result = await resizeImageClient(raw, { maxEdge: 1920, quality: 0.86 });

    expect(result.resized).toBe(true);
    expect(result.file.type).toBe("image/jpeg");
    expect(result.file.size).toBe(220_000);
    expect(result.file.name).toBe("IMG_0042.jpg");
    // 4032x3024 scaled to maxEdge 1920 => 1920x1440
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1920, 1440);
    expect(close).toHaveBeenCalledTimes(1);
    // Canvas dimensions cleared to 0 to release mobile GPU/memory pools.
    expect(createdCanvases[0]?.width).toBe(0);
    expect(createdCanvases[0]?.height).toBe(0);
  });

  it("never returns a larger file than the input and closes the bitmap on errors", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 1200, height: 900, close })
    );
    class BloatedCanvas {
      width = 0;
      height = 0;
      getContext() {
        return { drawImage: vi.fn() };
      }
      async convertToBlob() {
        return new Blob([new Uint8Array(900_000)], { type: "image/jpeg" });
      }
    }
    vi.stubGlobal("OffscreenCanvas", BloatedCanvas);

    const input = new File([new Uint8Array(500_000)], "tight.jpg", { type: "image/jpeg" });
    const result = await resizeImageClient(input, { maxEdge: 1920, quality: 0.86 });
    expect(result).toEqual({ file: input, resized: false });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
