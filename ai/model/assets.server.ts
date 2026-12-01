import "server-only";

import { AssetStatus } from "@/generated/prisma/enums";
import prisma from "@/lib/prisma";
import { getAssetObjectBytes } from "@/lib/storage";

/** A project's stored assets, as the model's attachments read them. */
export function projectAssets(projectId: string) {
  return {
    async read(assetId: string) {
      const asset = await prisma.asset.findFirst({
        where: { id: assetId, projectId, status: AssetStatus.READY },
        select: { objectKey: true },
      });
      if (!asset)
        throw new Error(`Attachment ${assetId} is no longer available`);
      return getAssetObjectBytes(asset.objectKey);
    },
    /** Whether every one of these assets is still there. */
    async available(assetIds: string[]) {
      if (!assetIds.length) return true;
      const count = await prisma.asset.count({
        where: { id: { in: assetIds }, projectId, status: AssetStatus.READY },
      });
      return count === new Set(assetIds).size;
    },
  };
}
