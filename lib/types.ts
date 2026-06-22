// Shared types for the Groq × Notion lesson generator.

export type NotionPropertyType =
  | "title"
  | "rich_text"
  | "number"
  | "select"
  | "multi_select"
  | "status"
  | "date"
  | "people"
  | "checkbox"
  | "url"
  | "email"
  | "phone_number"
  | "formula"
  | "relation"
  | "rollup"
  | "created_time"
  | "last_edited_time"
  | "created_by"
  | "last_edited_by"
  | "files"
  | "unique_id"
  | string;

export interface NotionPropertyMeta {
  id: string;
  name: string;
  type: NotionPropertyType;
}

export interface DatabaseInfo {
  id: string;
  title: string;
  url: string;
  properties: NotionPropertyMeta[];
}

/** Which Notion property feeds each part of the lesson prompt. */
export interface PropertyMapping {
  /** 수업주제 — usually the title property. */
  topic: string;
  /** 수업목표. */
  objective: string;
  /** 수업내용. */
  content: string;
}

export interface LessonRow {
  pageId: string;
  /** Display title (from the title property). */
  title: string;
  topic: string;
  objective: string;
  content: string;
  /** True when the page already has body content. */
  hasBody: boolean;
  url: string;
}

export interface ApiError {
  error: string;
  status?: number;
}
