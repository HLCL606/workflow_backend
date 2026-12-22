import { z } from 'zod';

export const avatarUploadTicketSchema = z.object({
  contentType: z.string().trim().min(1, 'contentType 不能为空'),
});
export type AvatarUploadTicketInput = z.infer<typeof avatarUploadTicketSchema>;

export const confirmAvatarSchema = z.object({
  key: z.string().trim().min(1, 'key 不能为空'),
});
export type ConfirmAvatarInput = z.infer<typeof confirmAvatarSchema>;
