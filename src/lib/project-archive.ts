import { createContext, useContext } from "react";

/** A finished project is archived: read only, and no more notifications from the client. */
export const isArchived = (project: { status: string } | null | undefined) => project?.status === "completed";

/** Set by the project page; the sections read it to hide what would change an archived project. */
export const ArchiveContext = createContext(false);
export const useArchived = () => useContext(ArchiveContext);

/** Raised (window event) when the database refuses a change because the project is archived. */
export const ARCHIVED_EVENT = "frx-project-archived";
