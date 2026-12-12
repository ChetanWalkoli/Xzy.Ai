import { API_ROUTES } from "@xzy/api-contracts";
import type { DeletionRequestDto } from "@xzy/shared-types";
import type { CreateDeletionRequestInput } from "@xzy/validation";
import { apiDownloadBlob, apiFetch } from "../../lib/api-client";

export const privacyApi = {
  downloadExport: async (): Promise<{ filename: string }> => {
    const { blob, filename } = await apiDownloadBlob(
      API_ROUTES.privacy.exportData,
      `xzy-data-export-${new Date().toISOString().slice(0, 10)}.json`
    );

    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }

    return { filename };
  },

  getDeletionRequest: async (): Promise<DeletionRequestDto | null> => {
    const data = await apiFetch<{ deletionRequest: DeletionRequestDto | null }>(
      API_ROUTES.privacy.deletionRequest
    );
    return data.deletionRequest;
  },

  requestDeletion: async (input: CreateDeletionRequestInput): Promise<DeletionRequestDto> => {
    const data = await apiFetch<{ deletionRequest: DeletionRequestDto }>(
      API_ROUTES.privacy.deletionRequest,
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    );
    return data.deletionRequest;
  }
};
