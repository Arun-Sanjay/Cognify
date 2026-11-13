// Each project's materials and their search index (Phase 6).
//
// Layout, inside a project folder (docs/phase6-spec.md → Storage):
//   materials/                    files the user added (copied in; a file dropped here in Finder is picked up too)
//   materials/.index/index.json   { formatVersion: 1, materials: StoredMaterial[], nextMaterialNumber, removedLinkedFilePaths }
//   materials/.index/<id>.json    { materialId, pages: MaterialPage[] }: the extracted text, one record per page/slide/section
// Linked folders (links.json, ProjectStore) are indexed in place: their files
// are never copied, moved or changed.
//
// Material IDs ("m1", "m2"…) are per project and never reused, so a citation
// (cite:m3?page=245) in an old chat never points at a different file.
//
// Indexing runs in the background, two files at a time, text materials
// before images (an image costs a Haiku query; text search should be ready
// first). A file is re-indexed when its size or modification time differs
// from when it was indexed; while that runs, search keeps using its previous
// text. Changes to a project's index.json run one at a time, in order (a
// per-project promise chain, like GuideStore), and each one emits
// onMaterialUpdated for the materials it changed.
//
// Search is BM25 over every page of the project's indexed materials
// (searchText.ts), with each material's tokenised pages cached in memory
// until it's re-indexed.

import { constants as fileSystemConstants, type Dirent, type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError, writeJsonFileAtomically } from "../chatStore.js";
import type { MaterialPage, MaterialSearchHit, StoredMaterial } from "../protocol.js";
import type { ProjectLink, ProjectStore } from "../projectStore.js";
import {
  extractMaterialPages,
  isMaterialBundleName,
  MaterialExtractionError,
  materialFileSuffix,
  materialFileTypeForFileName,
  materialTitleForFileName,
} from "./extractText.js";
import { readImageForClaude, renderPdfPageForClaude, type ImageForClaude } from "./imageFiles.js";
import { isEmptySearchQuery, makeSearchablePage, makeSearchSnippet, parseSearchQuery, rankSearchablePages, type SearchablePage } from "./searchText.js";

const materialsFolderName = "materials";
const indexFolderName = ".index";
const indexFileName = "index.json";

/** search() returns 8 hits unless asked; never more than this (each hit is ~300 characters for Claude to read). */
const defaultSearchHitLimit = 8;
const maximumSearchHitLimit = 25;
/** read_material_pages returns at most this many pages per call. */
export const maximumPagesPerRead = 5;
/** How many files are extracted at once (PDF helpers are CPU-heavy; images are Haiku queries). */
const indexingConcurrency = 2;
/** A search refreshes linked folders in the background when the last look was longer ago than this. */
const linkedFolderRefreshIntervalMilliseconds = 60_000;
/** Walking a linked folder stops this deep, and after this many files (a whole drive linked by mistake). */
const maximumLinkedFolderDepth = 24;
const maximumFilesPerLinkedFolder = 10_000;
/** Folders a walk never enters, besides hidden ones (".obsidian", ".trash", ".git"…). */
const skippedFolderNames = new Set(["node_modules"]);
/** A material of a linked folder that went missing says this; it's back to normal when the folder returns. */
const missingLinkedFolderMessagePrefix = "The linked folder";
/**
 * A folder holding one of these is an app's own (a project or a chat):
 * never indexed as notes. Curzor's too, the app Cognify was forked from: a
 * linked Curzor folder (to reuse its project's textbooks) would otherwise
 * index Curzor's chats, their screenshots of the user's screen included.
 */
const appOwnedIdentityFileNames = new Set([".cognify-project.json", ".cognify-chat.json", ".curzor-project.json", ".curzor-chat.json"]);

type MaterialIndexFile = {
  formatVersion: 1;
  materials: StoredMaterial[];
  /** The next material is m<nextMaterialNumber>: IDs are never reused, even after a removal. */
  nextMaterialNumber: number;
  /** Files in linked folders the user removed from the project: refreshes leave them out. */
  removedLinkedFilePaths: string[];
};

type MaterialPagesFile = { materialId: string; pages: MaterialPage[] };

type IndexingTask = { projectId: string; materialId: string; isImage: boolean };

/** A material's pages, tokenised for search, valid while the material's indexedAt and title are unchanged. */
type CachedMaterialPages = { indexedAt: string; title: string; pages: MaterialPage[]; searchablePages: SearchablePage[] };

type ProjectFolders = { materialsDirectory: string; indexDirectory: string };

/**
 * What a change to a project's index returns: its result, and the materials
 * it changed (for onMaterialUpdated). The index is saved when `indexChanged`
 * says so, or, when that's left out, when a material changed or left.
 */
type IndexChangeOutcome<Result> = { result: Result; changedMaterials: StoredMaterial[]; indexChanged?: boolean };

/** The version of a file the index compares: size and modification time (a bundle's are its contents'). */
type FileVersion = { size: number; modifiedAt: string };

export type MaterialIndexOptions = {
  pdfHelperPath: string | null;
  /** One-shot Haiku description of an image (all its visible text included); the bridge passes the real one, tests a fake. */
  describeImage: (imagePath: string) => Promise<string>;
  onMaterialUpdated: (projectId: string, material: StoredMaterial) => void;
  /** Optional: a material left the project (removed, or its linked file was deleted). The protocol has no event for it; the bridge may refresh the project. */
  onMaterialRemoved?: (projectId: string, materialId: string) => void;
};

export class MaterialIndex {
  private readonly pendingChangeByProjectId = new Map<string, Promise<unknown>>();
  private readonly cachedPagesByProjectId = new Map<string, Map<string, CachedMaterialPages>>();
  private readonly indexingQueue: IndexingTask[] = [];
  /** `<projectId>/<materialId>` of every task queued or running, so a material is never queued twice. */
  private readonly scheduledIndexingKeys = new Set<string>();
  private runningIndexingTaskCount = 0;
  private runningBackgroundRefreshCount = 0;
  private readonly idleWaiters: Array<() => void> = [];
  private readonly lastLinkedFolderRefreshByProjectId = new Map<string, number>();
  /** Projects whose interrupted indexing (status "indexing" left by a quit) has been queued again. */
  private readonly projectsCheckedForInterruptedIndexing = new Set<string>();

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly options: MaterialIndexOptions,
  ) {}

  // MARK: Listing

  async listMaterials(projectId: string): Promise<StoredMaterial[]> {
    return (await this.readIndexAfterPendingChanges(projectId)).materials;
  }

  async getMaterialPage(projectId: string, materialId: string, pageNumber: number): Promise<{ material: StoredMaterial; page: MaterialPage | null }> {
    const material = await this.findMaterialOrThrow(projectId, materialId);
    const pages = await this.loadPages(projectId, material);
    return { material, page: pages?.find((page) => page.number === pageNumber) ?? null };
  }

  // MARK: Adding and removing

  /**
   * Copies the files into the project's materials/ folder (a name already
   * there gets " 2") and indexes them in the background. Returns them with
   * status "indexing" (or "failed" for formats Cognify can't read, like
   * Keynote, with what to do instead). Files Cognify doesn't take at all, or
   * folders, refuse the whole command, so nothing is half-added.
   */
  async addMaterials(projectId: string, filePaths: string[]): Promise<StoredMaterial[]> {
    const sourceFiles: Array<{ sourcePath: string; fileName: string }> = [];
    const refusedFileNames: string[] = [];
    for (const filePath of filePaths) {
      const sourcePath = path.resolve(filePath);
      const fileName = path.basename(sourcePath);
      let sourceStats: Stats;
      try {
        sourceStats = await fs.stat(sourcePath);
      } catch {
        throw new Error(`There's no file at ${sourcePath}`);
      }
      if (sourceStats.isDirectory() && !isMaterialBundleName(fileName)) {
        throw new Error(`“${fileName}” is a folder: link it (Link a Folder…) to index the files inside`);
      }
      if (!materialFileTypeForFileName(fileName)) refusedFileNames.push(fileName);
      else sourceFiles.push({ sourcePath, fileName });
    }
    if (refusedFileNames.length > 0) {
      throw new Error(
        `Cognify can't read ${refusedFileNames.map((fileName) => `“${fileName}”`).join(", ")}. ` +
          "It reads PDFs, PowerPoint (.pptx), documents (.docx, .rtf, .odt, .html), notes (.md, .txt), Excalidraw drawings and images.",
      );
    }

    return this.changeIndex(projectId, async (indexFile, folders) => {
      await fs.mkdir(folders.materialsDirectory, { recursive: true });
      const addedMaterials: StoredMaterial[] = [];
      for (const { sourcePath, fileName } of sourceFiles) {
        // A file already in materials/ (put there in Finder) is taken in place, not copied beside itself.
        const isAlreadyInMaterials = path.dirname(sourcePath) === folders.materialsDirectory;
        const alreadyListed = isAlreadyInMaterials ? indexFile.materials.find((material) => material.linkId === null && material.fileName === fileName) : undefined;
        if (alreadyListed) {
          addedMaterials.push(alreadyListed);
          continue;
        }
        const storedFilePath = isAlreadyInMaterials ? sourcePath : await copyIntoMaterialsFolder(sourcePath, folders.materialsDirectory);
        const storedFileName = path.basename(storedFilePath);
        const material = makeNewMaterial(
          indexFile,
          { filePath: storedFilePath, fileName: storedFileName, title: materialTitleForFileName(storedFileName), linkId: null },
          await readFileVersion(storedFilePath),
        );
        indexFile.materials.push(material);
        addedMaterials.push(material);
        if (material.status === "indexing") this.scheduleIndexing(projectId, material);
      }
      return { result: addedMaterials, changedMaterials: addedMaterials, indexChanged: true };
    });
  }

  /**
   * Takes a material out of the project. A copied file is deleted from
   * materials/ (the user's original is untouched); a file in a linked folder
   * is never touched, only left out of later refreshes.
   */
  async removeMaterial(projectId: string, materialId: string): Promise<void> {
    await this.changeIndex(projectId, async (indexFile, folders) => {
      const material = indexFile.materials.find((candidate) => candidate.materialId === materialId);
      if (!material) throw new Error(`There's no material ${materialId} in this project`);
      indexFile.materials = indexFile.materials.filter((candidate) => candidate !== material);
      if (material.linkId === null) {
        await fs.rm(material.filePath, { recursive: true, force: true });
      } else if (!indexFile.removedLinkedFilePaths.includes(material.filePath)) {
        indexFile.removedLinkedFilePaths.push(material.filePath);
      }
      await this.forgetMaterialPages(projectId, folders, materialId);
      return { result: undefined, changedMaterials: [], indexChanged: true };
    });
  }

  // MARK: Linked folders

  /**
   * Links a folder (an Obsidian vault folder) and indexes its files in place:
   * every supported file in it and its subfolders, except hidden folders
   * (.obsidian, .trash, .git), node_modules and Cognify's or Curzor's own folders.
   * Linking a folder again is a refresh, and brings back files removed from
   * the project before. Returns that folder's materials.
   */
  async linkFolder(projectId: string, folderPath: string): Promise<StoredMaterial[]> {
    const link = await this.projectStore.addLink(projectId, folderPath);
    return this.changeIndex(projectId, async (indexFile) => {
      const linkFolderPrefix = `${path.resolve(link.path)}${path.sep}`;
      indexFile.removedLinkedFilePaths = indexFile.removedLinkedFilePaths.filter((removedFilePath) => !removedFilePath.startsWith(linkFolderPrefix));
      const changedMaterials = await this.reconcileLinkedFolder(projectId, indexFile, link);
      this.lastLinkedFolderRefreshByProjectId.set(projectId, Date.now());
      return { result: indexFile.materials.filter((material) => material.linkId === link.linkId), changedMaterials, indexChanged: true };
    });
  }

  /**
   * Brings the index up to date with the files: in every linked folder and
   * in materials/ itself, a changed file (size or modification time) is
   * re-indexed, a new one added, a deleted one dropped, and a file that was
   * only renamed or moved within its folder keeps its material ID. Returns
   * every material.
   */
  async refreshLinkedFolders(projectId: string): Promise<StoredMaterial[]> {
    const links = await this.projectStore.listLinks(projectId);
    return this.changeIndex(projectId, async (indexFile, folders) => {
      const changedMaterials: StoredMaterial[] = [];
      for (const link of links) changedMaterials.push(...(await this.reconcileLinkedFolder(projectId, indexFile, link)));
      // Materials of a link that's gone from links.json (edited by hand) leave with it.
      const linkIds = new Set(links.map((link) => link.linkId));
      for (const orphanedMaterial of indexFile.materials.filter((material) => material.linkId !== null && !linkIds.has(material.linkId))) {
        indexFile.materials = indexFile.materials.filter((material) => material !== orphanedMaterial);
        await this.forgetMaterialPages(projectId, folders, orphanedMaterial.materialId);
      }
      changedMaterials.push(...(await this.reconcileMaterialsFolder(projectId, indexFile, folders)));
      this.lastLinkedFolderRefreshByProjectId.set(projectId, Date.now());
      // Saved only when something changed: a background refresh that finds nothing new writes nothing.
      return { result: indexFile.materials, changedMaterials };
    });
  }

  // MARK: Search and reading

  /**
   * The best pages for the query across the project's materials (or only
   * `materialIds`), best first: BM25 with a title boost; "quoted phrases"
   * must all appear. Each hit has the page's citation label and a snippet
   * around the best match.
   */
  async search(projectId: string, query: string, limit = defaultSearchHitLimit, materialIds: string[] | null = null): Promise<MaterialSearchHit[]> {
    const parsedQuery = parseSearchQuery(query);
    if (isEmptySearchQuery(parsedQuery)) return [];
    const indexFile = await this.readIndexAfterPendingChanges(projectId);
    this.refreshLinkedFoldersInBackgroundWhenStale(projectId);

    const allowedMaterialIds = materialIds ? new Set(materialIds) : null;
    const searchableMaterials = indexFile.materials.filter(
      (material) => hasSearchablePages(material) && (allowedMaterialIds === null || allowedMaterialIds.has(material.materialId)),
    );
    const candidatePages: Array<{ material: StoredMaterial; page: MaterialPage; searchablePage: SearchablePage }> = [];
    for (const material of searchableMaterials) {
      const cachedPages = await this.loadCachedPages(projectId, material);
      if (!cachedPages) continue;
      cachedPages.pages.forEach((page, pageIndex) => candidatePages.push({ material, page, searchablePage: cachedPages.searchablePages[pageIndex] }));
    }

    const hitLimit = Math.min(maximumSearchHitLimit, Math.max(1, Math.floor(limit) || defaultSearchHitLimit));
    return rankSearchablePages(
      candidatePages.map((candidatePage) => candidatePage.searchablePage),
      parsedQuery,
    )
      .slice(0, hitLimit)
      .map(({ pageIndex, score }) => {
        const { material, page } = candidatePages[pageIndex];
        return {
          materialId: material.materialId,
          title: material.title,
          pageNumber: page.number,
          pageLabel: page.label,
          score: Math.round(score * 1000) / 1000,
          snippet: makeSearchSnippet(page.text, parsedQuery),
        };
      });
  }

  /** Pages `fromPage`…`toPage` (just `fromPage` without it) of one material, at most 5. */
  async readPages(projectId: string, materialId: string, fromPage: number, toPage?: number): Promise<{ material: StoredMaterial; pages: MaterialPage[] }> {
    const material = await this.findMaterialOrThrow(projectId, materialId);
    if (!Number.isInteger(fromPage) || fromPage < 1) throw new Error("Pages are numbered from 1");
    const pages = await this.loadPages(projectId, material);
    if (!pages) throw new Error(describeUnreadableMaterial(material));
    const lastPageNumber = pages.length > 0 ? pages[pages.length - 1].number : 0;
    if (fromPage > lastPageNumber) {
      throw new Error(`${material.materialId} “${material.title}” has ${describePageCount(material.kind, pages.length)}`);
    }
    const requestedLastPage = Math.max(fromPage, Number.isInteger(toPage) ? (toPage as number) : fromPage);
    const lastPageToRead = Math.min(requestedLastPage, fromPage + maximumPagesPerRead - 1);
    return { material, pages: pages.filter((page) => page.number >= fromPage && page.number <= lastPageToRead) };
  }

  /**
   * A page as an image, for figures and equations: a PDF page rendered by the
   * PDFKit helper, an image material as itself. Other kinds have no page
   * images (null).
   */
  async renderPage(projectId: string, materialId: string, pageNumber: number): Promise<ImageForClaude | null> {
    const material = await this.findMaterialOrThrow(projectId, materialId);
    if (material.kind === "image") return readImageForClaude(material.filePath);
    if (material.kind !== "pdf") return null;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || (material.pageCount > 0 && pageNumber > material.pageCount)) {
      throw new Error(`${material.materialId} “${material.title}” has ${describePageCount(material.kind, material.pageCount)}`);
    }
    return renderPdfPageForClaude(this.options.pdfHelperPath, material.filePath, pageNumber);
  }

  /** Resolves when no indexing or background refresh is running or queued (tests, harness). */
  whenIdle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  // MARK: Reconciling files with the index

  /** Adds, re-indexes, drops and follows renames for one linked folder. Returns the materials it changed. */
  private async reconcileLinkedFolder(projectId: string, indexFile: MaterialIndexFile, link: ProjectLink): Promise<StoredMaterial[]> {
    const linkFolderPath = path.resolve(link.path);
    const linkMaterials = indexFile.materials.filter((material) => material.linkId === link.linkId);
    let foundFiles: FoundMaterialFile[];
    try {
      foundFiles = await listMaterialFilesInFolder(linkFolderPath);
    } catch (error) {
      // The folder is gone or unreadable (an unplugged drive): keep its materials, marked, until it's back.
      const errorMessage = `${missingLinkedFolderMessagePrefix} “${link.title}” isn't there (${(error as NodeJS.ErrnoException).code ?? String(error)})`;
      const changedMaterials = linkMaterials.filter((material) => material.status !== "failed" || material.errorMessage !== errorMessage);
      for (const material of changedMaterials) Object.assign(material, { status: "failed", errorMessage });
      return changedMaterials;
    }
    const removedLinkedFilePaths = new Set(indexFile.removedLinkedFilePaths);
    const filesToTrack = foundFiles.filter((foundFile) => !removedLinkedFilePaths.has(foundFile.filePath));
    return this.reconcileFiles(projectId, indexFile, linkMaterials, filesToTrack, link.linkId, (foundFile) =>
      materialTitleForFileName(foundFile.relativePath.split(path.sep).join("/")),
    );
  }

  /** The project's own materials/: changed files re-indexed, files deleted in Finder dropped, files dropped in Finder added. */
  private async reconcileMaterialsFolder(projectId: string, indexFile: MaterialIndexFile, folders: ProjectFolders): Promise<StoredMaterial[]> {
    let folderEntries: Dirent[] = [];
    try {
      folderEntries = await fs.readdir(folders.materialsDirectory, { withFileTypes: true });
    } catch (error) {
      if (!isFileNotFoundError(error)) throw error;
    }
    const foundFiles: FoundMaterialFile[] = [];
    for (const folderEntry of folderEntries) {
      if (folderEntry.name.startsWith(".")) continue;
      const foundFile = await describeFoundFile(path.join(folders.materialsDirectory, folderEntry.name), folderEntry.name, folderEntry);
      if (foundFile) foundFiles.push(foundFile);
    }
    const copiedMaterials = indexFile.materials.filter((material) => material.linkId === null);
    return this.reconcileFiles(projectId, indexFile, copiedMaterials, foundFiles, null, (foundFile) => materialTitleForFileName(foundFile.fileName));
  }

  /**
   * The shared diff: `trackedMaterials` (one folder's materials) against the
   * files found there now. Changes `indexFile` in place and queues indexing.
   */
  private async reconcileFiles(
    projectId: string,
    indexFile: MaterialIndexFile,
    trackedMaterials: StoredMaterial[],
    foundFiles: FoundMaterialFile[],
    linkId: string | null,
    titleForFile: (foundFile: FoundMaterialFile) => string,
  ): Promise<StoredMaterial[]> {
    const changedMaterials: StoredMaterial[] = [];
    const materialsByFilePath = new Map(trackedMaterials.map((material) => [material.filePath, material]));
    const newFiles: FoundMaterialFile[] = [];

    for (const foundFile of foundFiles) {
      const material = materialsByFilePath.get(foundFile.filePath);
      if (!material) {
        newFiles.push(foundFile);
        continue;
      }
      materialsByFilePath.delete(foundFile.filePath);
      if (fileDiffersFromIndexedVersion(material, foundFile.version)) {
        changedMaterials.push(markForIndexing(material, foundFile.version));
      } else if (material.status === "failed" && material.errorMessage?.startsWith(missingLinkedFolderMessagePrefix)) {
        // Back after its folder was missing, unchanged: its pages are still good (or it needs indexing again).
        changedMaterials.push(material.indexedAt ? Object.assign(material, { status: "indexed", errorMessage: null }) : markForIndexing(material, foundFile.version));
      }
      if (material.status === "indexing") this.scheduleIndexing(projectId, material);
    }

    // What's left was deleted, renamed or moved. A new file with the same kind, size and
    // modification time is the same file under a new name: it keeps its ID (and citations).
    // Renames usually stay in their folder, so a candidate from the new file's folder wins a tie.
    const deletedMaterials = [...materialsByFilePath.values()];
    for (const newFile of newFiles) {
      const renameCandidates = deletedMaterials.filter(
        (material) =>
          material.kind === newFile.fileType.kind &&
          material.sourceSize === newFile.version.size &&
          material.sourceModifiedAt === newFile.version.modifiedAt,
      );
      const renamedMaterial =
        renameCandidates.find((material) => path.dirname(material.filePath) === path.dirname(newFile.filePath)) ?? renameCandidates[0];
      if (renamedMaterial) {
        deletedMaterials.splice(deletedMaterials.indexOf(renamedMaterial), 1);
        Object.assign(renamedMaterial, { filePath: newFile.filePath, fileName: newFile.fileName, title: titleForFile(newFile) });
        changedMaterials.push(renamedMaterial);
        continue;
      }
      const material = makeNewMaterial(indexFile, { filePath: newFile.filePath, fileName: newFile.fileName, title: titleForFile(newFile), linkId }, newFile.version);
      indexFile.materials.push(material);
      changedMaterials.push(material);
      if (material.status === "indexing") this.scheduleIndexing(projectId, material);
    }

    if (deletedMaterials.length > 0) {
      const folders = await this.projectFolders(projectId);
      for (const deletedMaterial of deletedMaterials) {
        indexFile.materials = indexFile.materials.filter((material) => material !== deletedMaterial);
        await this.forgetMaterialPages(projectId, folders, deletedMaterial.materialId);
      }
    }
    return changedMaterials;
  }

  private refreshLinkedFoldersInBackgroundWhenStale(projectId: string): void {
    const lastRefreshTime = this.lastLinkedFolderRefreshByProjectId.get(projectId) ?? 0;
    if (Date.now() - lastRefreshTime < linkedFolderRefreshIntervalMilliseconds) return;
    this.lastLinkedFolderRefreshByProjectId.set(projectId, Date.now());
    this.runningBackgroundRefreshCount += 1;
    this.refreshLinkedFolders(projectId)
      .catch((error) => console.error(`[materials] background refresh of project ${projectId} failed: ${String(error)}`))
      .finally(() => {
        this.runningBackgroundRefreshCount -= 1;
        this.resolveIdleWaitersIfIdle();
      });
  }

  // MARK: Background indexing

  private scheduleIndexing(projectId: string, material: StoredMaterial): void {
    const indexingKey = `${projectId}/${material.materialId}`;
    if (this.scheduledIndexingKeys.has(indexingKey)) return;
    this.scheduledIndexingKeys.add(indexingKey);
    this.indexingQueue.push({ projectId, materialId: material.materialId, isImage: material.kind === "image" });
    // Start once the change that queued it is saved: the task reads the saved index, and a
    // batch (addMaterials, a folder walk) is queued whole first, so text really goes before images.
    (this.pendingChangeByProjectId.get(projectId) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.startQueuedIndexingTasks());
  }

  private startQueuedIndexingTasks(): void {
    while (this.runningIndexingTaskCount < indexingConcurrency && this.indexingQueue.length > 0) {
      // Text first: an image waits until no text material is waiting.
      const nextTaskIndex = Math.max(0, this.indexingQueue.findIndex((task) => !task.isImage));
      const [task] = this.indexingQueue.splice(nextTaskIndex, 1);
      this.runningIndexingTaskCount += 1;
      this.runIndexingTask(task)
        .catch((error) => console.error(`[materials] indexing ${task.materialId} of project ${task.projectId} failed: ${String(error)}`))
        .finally(() => {
          this.scheduledIndexingKeys.delete(`${task.projectId}/${task.materialId}`);
          this.runningIndexingTaskCount -= 1;
          this.startQueuedIndexingTasks();
          this.resolveIdleWaitersIfIdle();
        });
    }
  }

  /**
   * Extracts one material's pages (outside the project's change chain: a big
   * PDF takes a while) and then records the result. The file's size and time
   * are read before extracting, so a change made meanwhile is caught by the
   * next refresh.
   */
  private async runIndexingTask(task: IndexingTask): Promise<void> {
    // Wait for the change that queued it to be saved.
    await this.pendingChangeByProjectId.get(task.projectId)?.catch(() => {});
    const indexFile = await this.readIndex(task.projectId);
    const material = indexFile.materials.find((candidate) => candidate.materialId === task.materialId);
    if (!material || material.status !== "indexing") return;

    let pages: MaterialPage[] | null = null;
    let errorMessage: string | null = null;
    let versionBeforeExtracting: FileVersion | null = null;
    try {
      versionBeforeExtracting = await readFileVersion(material.filePath);
      pages = await extractMaterialPages(material.filePath, material.kind, {
        pdfHelperPath: this.options.pdfHelperPath,
        describeImage: this.options.describeImage,
      });
    } catch (error) {
      errorMessage = describeExtractionFailure(error);
      console.error(`[materials] couldn't index ${material.filePath}: ${String(error)}`);
    }

    const folders = await this.projectFolders(task.projectId);
    if (pages) {
      // The pages are saved before the index says "indexed", so an indexed material always has its pages.
      await fs.mkdir(folders.indexDirectory, { recursive: true });
      await writeJsonFileAtomically(pagesFilePath(folders, task.materialId), { materialId: task.materialId, pages } satisfies MaterialPagesFile);
    }

    await this.changeIndex(task.projectId, async (latestIndexFile) => {
      const latestMaterial = latestIndexFile.materials.find((candidate) => candidate.materialId === task.materialId);
      if (!latestMaterial || latestMaterial.filePath !== material.filePath) {
        // Removed (or replaced) while it was being read: don't leave its pages behind.
        if (!latestMaterial) await this.forgetMaterialPages(task.projectId, folders, task.materialId);
        return { result: undefined, changedMaterials: [], indexChanged: false };
      }
      const now = new Date().toISOString();
      if (versionBeforeExtracting) {
        latestMaterial.sourceSize = versionBeforeExtracting.size;
        latestMaterial.sourceModifiedAt = versionBeforeExtracting.modifiedAt;
      }
      if (pages) {
        Object.assign(latestMaterial, { status: "indexed", errorMessage: null, pageCount: pages.length, indexedAt: now });
      } else {
        // Failed: the message says why, and earlier pages (from an older version of the file) aren't searched any more.
        Object.assign(latestMaterial, { status: "failed", errorMessage });
      }
      this.cachedPagesByProjectId.get(task.projectId)?.delete(task.materialId);
      return { result: undefined, changedMaterials: [latestMaterial], indexChanged: true };
    });
  }

  private isIdle(): boolean {
    return this.indexingQueue.length === 0 && this.runningIndexingTaskCount === 0 && this.runningBackgroundRefreshCount === 0;
  }

  private resolveIdleWaitersIfIdle(): void {
    if (!this.isIdle()) return;
    for (const resolveWaiter of this.idleWaiters.splice(0)) resolveWaiter();
  }

  // MARK: Pages

  /** The material's pages, from the cache or its pages file; null when it has none (not indexed yet, failed). */
  private async loadPages(projectId: string, material: StoredMaterial): Promise<MaterialPage[] | null> {
    return (await this.loadCachedPages(projectId, material))?.pages ?? null;
  }

  private async loadCachedPages(projectId: string, material: StoredMaterial): Promise<CachedMaterialPages | null> {
    if (!material.indexedAt) return null;
    let cachedPagesByMaterialId = this.cachedPagesByProjectId.get(projectId);
    if (!cachedPagesByMaterialId) {
      cachedPagesByMaterialId = new Map();
      this.cachedPagesByProjectId.set(projectId, cachedPagesByMaterialId);
    }
    const cachedPages = cachedPagesByMaterialId.get(material.materialId);
    if (cachedPages && cachedPages.indexedAt === material.indexedAt && cachedPages.title === material.title) return cachedPages;

    const folders = await this.projectFolders(projectId);
    let pagesFile: MaterialPagesFile;
    try {
      pagesFile = JSON.parse(await fs.readFile(pagesFilePath(folders, material.materialId), "utf8")) as MaterialPagesFile;
    } catch (error) {
      // The pages file was deleted or damaged by hand: index the material again.
      console.error(`[materials] pages of ${material.materialId} unreadable, indexing it again: ${String(error)}`);
      await this.reindexMaterial(projectId, material.materialId);
      return null;
    }
    const pages = Array.isArray(pagesFile.pages) ? pagesFile.pages : [];
    const freshCachedPages: CachedMaterialPages = {
      indexedAt: material.indexedAt,
      title: material.title,
      pages,
      searchablePages: pages.map((page) => makeSearchablePage(page.text, searchTitleForPage(material, page))),
    };
    cachedPagesByMaterialId.set(material.materialId, freshCachedPages);
    return freshCachedPages;
  }

  private async reindexMaterial(projectId: string, materialId: string): Promise<void> {
    await this.changeIndex(projectId, async (indexFile) => {
      const material = indexFile.materials.find((candidate) => candidate.materialId === materialId);
      if (!material) return { result: undefined, changedMaterials: [], indexChanged: false };
      Object.assign(material, { status: "indexing", errorMessage: null, indexedAt: null, pageCount: 0 });
      this.scheduleIndexing(projectId, material);
      return { result: undefined, changedMaterials: [material], indexChanged: true };
    });
  }

  private async forgetMaterialPages(projectId: string, folders: ProjectFolders, materialId: string): Promise<void> {
    this.cachedPagesByProjectId.get(projectId)?.delete(materialId);
    await fs.rm(pagesFilePath(folders, materialId), { force: true });
  }

  // MARK: Index file

  private async findMaterialOrThrow(projectId: string, materialId: string): Promise<StoredMaterial> {
    const material = (await this.readIndexAfterPendingChanges(projectId)).materials.find((candidate) => candidate.materialId === materialId);
    if (!material) throw new Error(`There's no material ${materialId} in this project`);
    return material;
  }

  /**
   * The index as of every change made so far. A failed change is that
   * command's error, never this read's. The first read of a project after a
   * restart queues again whatever was being indexed when the bridge quit.
   */
  private async readIndexAfterPendingChanges(projectId: string): Promise<MaterialIndexFile> {
    await this.pendingChangeByProjectId.get(projectId)?.catch(() => {});
    const indexFile = await this.readIndex(projectId);
    if (!this.projectsCheckedForInterruptedIndexing.has(projectId)) {
      this.projectsCheckedForInterruptedIndexing.add(projectId);
      for (const material of indexFile.materials) if (material.status === "indexing") this.scheduleIndexing(projectId, material);
    }
    return indexFile;
  }

  private async readIndex(projectId: string): Promise<MaterialIndexFile> {
    const folders = await this.projectFolders(projectId);
    const indexFilePath = path.join(folders.indexDirectory, indexFileName);
    let parsedIndex: Partial<MaterialIndexFile>;
    try {
      parsedIndex = JSON.parse(await fs.readFile(indexFilePath, "utf8")) as Partial<MaterialIndexFile>;
    } catch (error) {
      if (!isFileNotFoundError(error)) {
        // Kept aside (not overwritten by the next save) so nothing is lost for good.
        const keptAsidePath = `${indexFilePath}.unreadable-${Date.now()}`;
        console.error(`[materials] ${indexFilePath} unreadable, starting a new index (old one kept as ${keptAsidePath}): ${String(error)}`);
        await fs.rename(indexFilePath, keptAsidePath).catch(() => {});
      }
      parsedIndex = {};
    }
    const materials = (Array.isArray(parsedIndex.materials) ? parsedIndex.materials : [])
      .filter((material) => {
        // IDs name the pages files, and a copied material's file is materials/<fileName> (removing
        // either deletes it), so a hand-edited ID or name that isn't plain ("..", "a/b") is never trusted.
        const hasUsableNames = typeof material?.materialId === "string" && /^m\d+$/.test(material.materialId) && (material.linkId !== null || isPlainFileName(material.fileName));
        if (!hasUsableNames) console.error(`[materials] ignoring an entry of ${indexFilePath} with an unusable ID or file name: ${JSON.stringify(material)}`);
        return hasUsableNames;
      })
      .map((material) =>
        // Copied files live in this project's materials/: their path follows a renamed project folder.
        material.linkId === null ? { ...material, filePath: path.join(folders.materialsDirectory, material.fileName) } : material,
      );
    const highestMaterialNumber = Math.max(0, ...materials.map((material) => Number(/^m(\d+)$/.exec(material.materialId)?.[1] ?? 0)));
    return {
      formatVersion: 1,
      materials,
      nextMaterialNumber: Math.max(parsedIndex.nextMaterialNumber ?? 1, highestMaterialNumber + 1),
      removedLinkedFilePaths: Array.isArray(parsedIndex.removedLinkedFilePaths) ? parsedIndex.removedLinkedFilePaths : [],
    };
  }

  /**
   * Runs `applyChange` on the project's index and saves it, one change at a
   * time per project, then reports the materials it changed.
   */
  private changeIndex<Result>(
    projectId: string,
    applyChange: (indexFile: MaterialIndexFile, folders: ProjectFolders) => Promise<IndexChangeOutcome<Result>>,
  ): Promise<Result> {
    const previousChange = this.pendingChangeByProjectId.get(projectId) ?? Promise.resolve();
    const thisChange = previousChange
      .catch(() => {})
      .then(async () => {
        const folders = await this.projectFolders(projectId);
        const indexFile = await this.readIndex(projectId);
        const materialIdsBefore = indexFile.materials.map((material) => material.materialId);
        const { result, changedMaterials, indexChanged } = await applyChange(indexFile, folders);
        const remainingMaterialIds = new Set(indexFile.materials.map((material) => material.materialId));
        const removedMaterialIds = materialIdsBefore.filter((materialId) => !remainingMaterialIds.has(materialId));
        if (indexChanged ?? (changedMaterials.length > 0 || removedMaterialIds.length > 0)) {
          indexFile.materials.sort(compareMaterialIds);
          await fs.mkdir(folders.indexDirectory, { recursive: true });
          await writeJsonFileAtomically(path.join(folders.indexDirectory, indexFileName), indexFile);
        }
        // Events only after the save, so a listener reading the index sees what the event says.
        for (const changedMaterial of new Set(changedMaterials)) {
          if (indexFile.materials.includes(changedMaterial)) this.options.onMaterialUpdated(projectId, { ...changedMaterial });
        }
        for (const removedMaterialId of removedMaterialIds) this.options.onMaterialRemoved?.(projectId, removedMaterialId);
        return result;
      });
    this.pendingChangeByProjectId.set(projectId, thisChange);
    return thisChange;
  }

  private async projectFolders(projectId: string): Promise<ProjectFolders> {
    const materialsDirectory = path.join(await this.projectStore.projectFolderPath(projectId), materialsFolderName);
    return { materialsDirectory, indexDirectory: path.join(materialsDirectory, indexFolderName) };
  }
}

// MARK: - Materials

function makeNewMaterial(
  indexFile: MaterialIndexFile,
  file: { filePath: string; fileName: string; title: string; linkId: string | null },
  fileVersion: FileVersion,
): StoredMaterial {
  const fileType = materialFileTypeForFileName(file.fileName);
  if (!fileType) throw new Error(`Cognify can't read “${file.fileName}”`);
  const materialId = `m${indexFile.nextMaterialNumber}`;
  indexFile.nextMaterialNumber += 1;
  return {
    materialId,
    title: file.title,
    fileName: file.fileName,
    filePath: file.filePath,
    linkId: file.linkId,
    kind: fileType.kind,
    pageCount: 0,
    status: fileType.unreadableReason ? "failed" : "indexing",
    errorMessage: fileType.unreadableReason,
    sourceSize: fileVersion.size,
    sourceModifiedAt: fileVersion.modifiedAt,
    indexedAt: null,
  };
}

function fileDiffersFromIndexedVersion(material: StoredMaterial, fileVersion: FileVersion): boolean {
  return material.sourceSize !== fileVersion.size || material.sourceModifiedAt !== fileVersion.modifiedAt;
}

/** A changed file: queued for indexing again (unless it's a format Cognify can't read). Its old pages stay searchable meanwhile. */
function markForIndexing(material: StoredMaterial, fileVersion: FileVersion): StoredMaterial {
  const fileType = materialFileTypeForFileName(material.fileName);
  if (fileType?.unreadableReason) {
    return Object.assign(material, { status: "failed", errorMessage: fileType.unreadableReason, sourceSize: fileVersion.size, sourceModifiedAt: fileVersion.modifiedAt });
  }
  return Object.assign(material, { status: "indexing", errorMessage: null });
}

/** Indexed, or being re-indexed with its previous pages still on disk. */
function hasSearchablePages(material: StoredMaterial): boolean {
  return material.indexedAt !== null && (material.status === "indexed" || material.status === "indexing");
}

/** What the title boost compares: the material's title, and a note section's own heading. */
function searchTitleForPage(material: StoredMaterial, page: MaterialPage): string {
  const isHeadingLabel = page.label.startsWith("§ ") && !/^§ \d+$/.test(page.label);
  return isHeadingLabel ? `${material.title} ${page.label.slice(2)}` : material.title;
}

function compareMaterialIds(firstMaterial: StoredMaterial, secondMaterial: StoredMaterial): number {
  return Number(firstMaterial.materialId.slice(1)) - Number(secondMaterial.materialId.slice(1));
}

function isPlainFileName(fileName: unknown): fileName is string {
  return typeof fileName === "string" && fileName.length > 0 && fileName !== "." && fileName !== ".." && !/[/\\\u0000]/.test(fileName);
}

function pagesFilePath(folders: ProjectFolders, materialId: string): string {
  return path.join(folders.indexDirectory, `${materialId}.json`);
}

export function describePageCount(kind: StoredMaterial["kind"], pageCount: number): string {
  const unitName = kind === "pdf" ? "page" : kind === "slides" ? "slide" : kind === "document" || kind === "note" ? "section" : "page";
  return `${pageCount} ${unitName}${pageCount === 1 ? "" : "s"}`;
}

export function describeUnreadableMaterial(material: StoredMaterial): string {
  if (material.status === "failed") return `${material.materialId} “${material.title}” couldn't be read: ${material.errorMessage ?? "unknown error"}`;
  return `${material.materialId} “${material.title}” is still being indexed; try again in a moment`;
}

function describeExtractionFailure(error: unknown): string {
  if (error instanceof MaterialExtractionError) return error.message;
  if (isFileNotFoundError(error)) return "The file is gone";
  if (error instanceof SyntaxError) return `The file isn't in the format its name says (${error.message})`;
  return `Couldn't read this file (${error instanceof Error ? error.message : String(error)})`;
}

// MARK: - Files on disk

type FoundMaterialFile = {
  filePath: string;
  fileName: string;
  /** Inside the linked folder ("Week 1/Notes.md"), for the title. */
  relativePath: string;
  fileType: NonNullable<ReturnType<typeof materialFileTypeForFileName>>;
  version: FileVersion;
};

/** A file (or .rtfd bundle) Cognify takes, with its stats; null for anything else. Symbolic links to files count; to folders, not (no loops). */
async function describeFoundFile(filePath: string, relativePath: string, folderEntry: Dirent): Promise<FoundMaterialFile | null> {
  const fileName = folderEntry.name;
  const fileType = materialFileTypeForFileName(fileName);
  if (!fileType) return null;
  try {
    const stats = await fs.stat(filePath);
    const isBundle = stats.isDirectory() && isMaterialBundleName(fileName) && !folderEntry.isSymbolicLink();
    if (!stats.isFile() && !isBundle) return null;
    return { filePath, fileName, relativePath, fileType, version: await readFileVersion(filePath) };
  } catch {
    return null; // A broken link, or deleted while walking.
  }
}

/**
 * Every material file under a linked folder, walking subfolders but not
 * hidden ones (.obsidian, .trash, .git), node_modules, or folders that are
 * Cognify's or Curzor's own (a project or chat folder inside the vault).
 * Throws when the folder itself can't be read.
 */
async function listMaterialFilesInFolder(rootFolderPath: string): Promise<FoundMaterialFile[]> {
  const foundFiles: FoundMaterialFile[] = [];
  await fs.access(rootFolderPath, fileSystemConstants.R_OK);
  const walkFolder = async (folderPath: string, depth: number): Promise<void> => {
    if (depth > maximumLinkedFolderDepth || foundFiles.length >= maximumFilesPerLinkedFolder) return;
    let folderEntries: Dirent[];
    try {
      folderEntries = await fs.readdir(folderPath, { withFileTypes: true });
    } catch (error) {
      if (depth === 0) throw error;
      return; // A subfolder we can't read is skipped, not fatal.
    }
    if (depth > 0 && folderEntries.some((folderEntry) => appOwnedIdentityFileNames.has(folderEntry.name))) return;
    folderEntries.sort((firstEntry, secondEntry) => firstEntry.name.localeCompare(secondEntry.name));
    for (const folderEntry of folderEntries) {
      if (foundFiles.length >= maximumFilesPerLinkedFolder) {
        console.error(`[materials] ${rootFolderPath} has more than ${maximumFilesPerLinkedFolder} files; the rest aren't indexed`);
        return;
      }
      if (folderEntry.name.startsWith(".")) continue;
      const entryPath = path.join(folderPath, folderEntry.name);
      if (folderEntry.isDirectory() && !isMaterialBundleName(folderEntry.name)) {
        if (!skippedFolderNames.has(folderEntry.name)) await walkFolder(entryPath, depth + 1);
        continue;
      }
      const foundFile = await describeFoundFile(entryPath, path.relative(rootFolderPath, entryPath), folderEntry);
      if (foundFile) foundFiles.push(foundFile);
    }
  };
  await walkFolder(rootFolderPath, 0);
  return foundFiles;
}

/**
 * The file's size and modification time. A bundle's (.rtfd, a folder) are
 * the total size and newest time of its contents, so editing it counts as a change.
 */
async function readFileVersion(filePath: string): Promise<FileVersion> {
  const stats = await fs.stat(filePath);
  if (!stats.isDirectory()) return { size: stats.size, modifiedAt: stats.mtime.toISOString() };
  let totalSize = 0;
  let newestModificationTimeMs = stats.mtimeMs;
  for (const entry of await fs.readdir(filePath, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const entryStats = await fs.stat(path.join(entry.parentPath, entry.name)).catch(() => null);
    if (!entryStats) continue;
    totalSize += entryStats.size;
    newestModificationTimeMs = Math.max(newestModificationTimeMs, entryStats.mtimeMs);
  }
  return { size: totalSize, modifiedAt: new Date(newestModificationTimeMs).toISOString() };
}

/**
 * Copies a file (or .rtfd bundle) into materials/, as "<name> 2.pdf" when
 * the name is taken. Same-volume copies are APFS clones, so a big textbook
 * costs no time or space.
 */
async function copyIntoMaterialsFolder(sourcePath: string, materialsDirectory: string): Promise<string> {
  const fileName = path.basename(sourcePath);
  const suffix = materialFileSuffix(fileName);
  const baseName = fileName.slice(0, fileName.length - suffix.length);
  for (let attempt = 1; ; attempt++) {
    const destinationPath = path.join(materialsDirectory, attempt === 1 ? fileName : `${baseName} ${attempt}${suffix}`);
    try {
      if (isMaterialBundleName(fileName)) {
        // fs.cp merges into an existing folder instead of failing, so check first.
        const destinationExists = await fs.access(destinationPath).then(() => true, () => false);
        if (destinationExists) continue;
        await fs.cp(sourcePath, destinationPath, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      } else {
        await fs.copyFile(sourcePath, destinationPath, fileSystemConstants.COPYFILE_EXCL | fileSystemConstants.COPYFILE_FICLONE);
      }
      return destinationPath;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "EEXIST") continue;
      throw error;
    }
  }
}
