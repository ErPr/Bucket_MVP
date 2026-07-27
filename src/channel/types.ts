/**
 * Channel plugin interface (§4): Telegram is the only v1 channel, but
 * WhatsApp/Signal/SMS must be able to slot in as Phase-2 plugins, and the
 * console channel drives `make dev` with no external services.
 */

export type AttachmentKind = "image" | "voice" | "video" | "document";

export interface Attachment {
  kind: AttachmentKind;
  /** Channel-specific handle used to download the file (e.g. Telegram file_id). */
  fileId: string;
  mimeType?: string;
  fileName?: string;
}

export interface IncomingMessage {
  channel: string;
  /** Channel-native sender id, already allowlist-checked by the channel. */
  senderId: string;
  text?: string;
  attachments: Attachment[];
  receivedAt: string;
}

export type MessageHandler = (msg: IncomingMessage) => Promise<void>;

export interface Channel {
  readonly name: string;
  /** Begin receiving; resolves when the channel stops. */
  start(onMessage: MessageHandler): Promise<void>;
  /** Send a text message to the owner. */
  send(text: string): Promise<void>;
  /** Download an attachment to a local path; returns the path. */
  downloadAttachment(att: Attachment, destDir: string): Promise<string>;
  stop(): void;
}
