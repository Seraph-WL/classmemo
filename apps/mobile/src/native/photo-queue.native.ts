import { requireOptionalNativeModule } from "expo";
import type { SharedPhotoQueue } from "../ui/sharedPhotos";
export const photoQueue = requireOptionalNativeModule<SharedPhotoQueue>("ClassMemoPhotoInbox");
