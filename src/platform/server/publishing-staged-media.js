// A staged media upload, finished: its parts joined into one stored file (an
// "artifact") that posts can point at. Used by Publishing and by Personas.

import path from "node:path";
import { finalizeCentralStagedUpload, getCentralStagedUpload } from "./publishing-central-store.js";
import { storePublishingPreviewInput } from "./publishing-media-preview.js";
import { finalizeSupabaseJobArtifact } from "./supabase-job-control.js";

export async function finishStagedMedia(principalValue, stagedUploadId, previewInput = null) {
  let stage = await getCentralStagedUpload(principalValue.workspaceId, stagedUploadId);
  if (stage.offset !== stage.size) throw new Error("The media upload has not finished yet.");
  const previewArtifact = previewInput ? await storePublishingPreviewInput({
    workspaceId: principalValue.workspaceId,
    fileName: stage.fileName,
    originalName: stage.originalName,
    preview: previewInput,
  }).then((result) => result?.artifact || null).catch((error) => {
    console.warn("Publishing preview generation failed", error instanceof Error ? error.message : error);
    return null;
  }) : null;
  if (stage.artifactManifest) {
    return {
      originalName: stage.originalName,
      fileName: stage.fileName,
      mimeType: stage.mimeType,
      size: stage.size,
      extension: path.extname(stage.originalName),
      url: "",
      artifact: stage.artifactManifest,
      previewArtifact,
    };
  }
  if (stage.uploadStrategy === "signed_parts" || stage.artifactParts?.length) {
    const artifact = await finalizeSupabaseJobArtifact({
      workspaceId: principalValue.workspaceId,
      fileName: stage.fileName,
      originalName: stage.originalName,
      mimeType: stage.mimeType,
      byteSize: stage.size,
      parts: stage.artifactParts,
    });
    stage = await finalizeCentralStagedUpload(principalValue, stagedUploadId, artifact);
    return {
      originalName: stage.originalName,
      fileName: stage.fileName,
      mimeType: stage.mimeType,
      size: stage.size,
      extension: path.extname(stage.originalName),
      url: "",
      artifact: stage.artifactManifest,
      previewArtifact,
    };
  }
  throw new Error("The media upload has no stored parts. Please upload the file again.");
}
