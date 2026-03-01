"use client";

import { useState, useCallback } from "react";

interface UploadState {
  isUploading: boolean;
  progress: number;
  error: string | null;
  url: string | null;
}

interface UploadOptions {
  bucket?: "public" | "private";
  maxSizeMB?: number;
  allowedTypes?: string[];
}

/**
 * Hook for uploading files to R2 storage via the media upload API endpoint.
 * Provides progress tracking and error handling.
 */
export function useMediaUpload(options: UploadOptions = {}) {
  const {
    bucket = "public",
    maxSizeMB = 5,
    allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"],
  } = options;

  const [state, setState] = useState<UploadState>({
    isUploading: false,
    progress: 0,
    error: null,
    url: null,
  });

  const validate = useCallback(
    (file: File): string | null => {
      if (file.size > maxSizeMB * 1024 * 1024) {
        return `File too large. Maximum size is ${maxSizeMB}MB.`;
      }
      if (allowedTypes.length > 0 && !allowedTypes.includes(file.type)) {
        return `File type "${file.type}" not allowed. Accepted: ${allowedTypes.join(", ")}`;
      }
      return null;
    },
    [maxSizeMB, allowedTypes]
  );

  const upload = useCallback(
    async (file: File): Promise<string | null> => {
      const validationError = validate(file);
      if (validationError) {
        setState({ isUploading: false, progress: 0, error: validationError, url: null });
        return null;
      }

      setState({ isUploading: true, progress: 0, error: null, url: null });

      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("bucket", bucket);

        setState((prev) => ({ ...prev, progress: 30 }));

        const response = await fetch("/api/media/upload", {
          method: "POST",
          body: formData,
        });

        setState((prev) => ({ ...prev, progress: 80 }));

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          const errorMsg =
            ((data as Record<string, unknown>).error as string) ||
            `Upload failed (${response.status})`;
          setState({ isUploading: false, progress: 0, error: errorMsg, url: null });
          return null;
        }

        const result = (await response.json()) as { url: string };
        setState({ isUploading: false, progress: 100, error: null, url: result.url });
        return result.url;
      } catch {
        setState({
          isUploading: false,
          progress: 0,
          error: "Upload failed. Please try again.",
          url: null,
        });
        return null;
      }
    },
    [bucket, validate]
  );

  const reset = useCallback(() => {
    setState({ isUploading: false, progress: 0, error: null, url: null });
  }, []);

  return {
    ...state,
    upload,
    reset,
    validate,
  };
}
