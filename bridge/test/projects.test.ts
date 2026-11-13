// Offline checks of projects (ProjectStore) and of chats in projects
// (ChatStore's Phase 6 changes), against throwaway folders.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { ChatStore } from "../src/chatStore.js";
import { ProjectStore } from "../src/projectStore.js";

type ThrowawayStores = {
  rootDirectory: string;
  projectsRootDirectory: string;
  chatsRootDirectory: string;
  chatIndexFilePath: string;
  projectStore: ProjectStore;
  chatStore: ChatStore;
};

async function makeStores(testContext: TestContext): Promise<ThrowawayStores> {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "cognify-projects-test-"));
  testContext.after(() => fs.rm(rootDirectory, { recursive: true, force: true }));
  const projectsRootDirectory = path.join(rootDirectory, "projects");
  const chatsRootDirectory = path.join(rootDirectory, "chats");
  const chatIndexFilePath = path.join(rootDirectory, "app-support", "chat-index.json");
  const projectStore = new ProjectStore(projectsRootDirectory);
  const chatStore = new ChatStore(chatsRootDirectory, chatIndexFilePath, {
    projectsRootDirectory,
    projectIdForChatFolder: (chatFolderPath) => projectStore.projectIdForChatFolder(chatFolderPath),
  });
  await chatStore.initialize();
  return { rootDirectory, projectsRootDirectory, chatsRootDirectory, chatIndexFilePath, projectStore, chatStore };
}

async function readJson(filePath: string): Promise<any> {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function pathExists(filePath: string): Promise<boolean> {
  return fs.access(filePath).then(() => true, () => false);
}

// MARK: - Projects

test("a new project is a folder with its identity, instructions, settings, links and materials", async (testContext) => {
  const { projectsRootDirectory, projectStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Computer Networks");

  assert.equal(project.name, "Computer Networks");
  assert.equal(project.folderPath, path.join(projectsRootDirectory, "Computer Networks"));
  assert.equal(project.instructions, "");
  assert.equal(project.defaultModel, null);
  assert.deepEqual([project.materialCount, project.chatCount, project.lessonCount], [0, 0, 0]);
  assert.ok(Date.parse(project.updatedAt) >= Date.parse(project.createdAt) - 1000);

  const identity = await readJson(path.join(project.folderPath, ".cognify-project.json"));
  assert.equal(identity.formatVersion, 1);
  assert.equal(identity.projectId, project.projectId);
  assert.equal(identity.createdAt, project.createdAt);
  assert.equal(await fs.readFile(path.join(project.folderPath, "instructions.md"), "utf8"), "");
  assert.deepEqual(await readJson(path.join(project.folderPath, "settings.json")), { defaultModel: null });
  assert.deepEqual(await readJson(path.join(project.folderPath, "links.json")), { formatVersion: 1, links: [] });
  assert.ok((await fs.stat(path.join(project.folderPath, "materials"))).isDirectory());

  assert.deepEqual((await projectStore.listProjects()).map((listedProject) => listedProject.projectId), [project.projectId]);
  assert.deepEqual(await projectStore.getProject(project.projectId), project);
});

test("names: a taken name gets \" 2\", unsafe characters become spaces, an empty name is refused, projects list by name", async (testContext) => {
  const { projectStore } = await makeStores(testContext);
  const firstProject = await projectStore.createProject("Networks");
  // Two at once still get different folders (creations run one at a time).
  const [secondProject, thirdProject] = await Promise.all([projectStore.createProject("Networks"), projectStore.createProject("Networks")]);
  assert.equal(firstProject.name, "Networks");
  assert.deepEqual([secondProject.name, thirdProject.name].sort(), ["Networks 2", "Networks 3"]);
  assert.equal((await projectStore.createProject("Algorithms: 2/3 week")).name, "Algorithms 2 3 week");
  await assert.rejects(projectStore.createProject("  / : "), /at least one letter or number/);
  assert.deepEqual(
    (await projectStore.listProjects()).map((project) => project.name),
    ["Algorithms 2 3 week", "Networks", "Networks 2", "Networks 3"],
  );
  await assert.rejects(projectStore.getProject("no-such-project"), /^Error: No project no-such-project/);
});

test("update renames the folder, saves the instructions and model; the project's chats follow the rename", async (testContext) => {
  const { projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const chat = await chatStore.createChat({ chatsDirectory: await projectStore.projectChatsDirectory(project.projectId) });
  assert.equal(chat.projectId, project.projectId);

  const updatedProject = await projectStore.updateProject(project.projectId, {
    name: "Networks (CS 301)",
    instructions: "Teach me at second-year level. Exams focus on TCP.",
    defaultModel: "opus",
  });
  assert.equal(updatedProject.name, "Networks (CS 301)");
  assert.equal(updatedProject.instructions, "Teach me at second-year level. Exams focus on TCP.");
  assert.equal(updatedProject.defaultModel, "opus");
  assert.equal(await pathExists(project.folderPath), false);
  assert.equal(await fs.readFile(path.join(updatedProject.folderPath, "instructions.md"), "utf8"), "Teach me at second-year level. Exams focus on TCP.");
  assert.equal(await projectStore.readInstructions(project.projectId), "Teach me at second-year level. Exams focus on TCP.");
  assert.equal((await readJson(path.join(updatedProject.folderPath, "settings.json"))).defaultModel, "opus");

  const movedChat = await chatStore.getChatSummary(chat.sessionId);
  assert.equal(path.dirname(path.dirname(movedChat.folderPath)), updatedProject.folderPath);
  assert.equal(movedChat.projectId, project.projectId);

  // A bad change changes nothing, even the parts that were fine.
  await assert.rejects(projectStore.updateProject(project.projectId, { name: "Renamed", defaultModel: "gpt" as never }), /Unknown model/);
  assert.equal((await projectStore.getProject(project.projectId)).name, "Networks (CS 301)");
  await assert.rejects(projectStore.updateProject(project.projectId, { name: " : " }), /at least one letter or number/);

  // Only the case changes: renamed in place (the folder "already exists" on a case-insensitive disk).
  assert.equal((await projectStore.updateProject(project.projectId, { name: "networks (cs 301)" })).name, "networks (cs 301)");
  assert.equal((await projectStore.updateProject(project.projectId, { defaultModel: null })).defaultModel, null);
});

test("a project renamed in Finder is found again by its identity, and so are its chats", async (testContext) => {
  const { projectsRootDirectory, projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const chat = await chatStore.createChat({ chatsDirectory: await projectStore.projectChatsDirectory(project.projectId) });
  await chatStore.appendMessage(chat.sessionId, { role: "user", text: "what is slow start?", inputMode: "typed", timestamp: new Date().toISOString() });

  const renamedFolderPath = path.join(projectsRootDirectory, "Renamed in Finder");
  await fs.rename(project.folderPath, renamedFolderPath);
  const foundProject = await projectStore.getProject(project.projectId);
  assert.equal(foundProject.name, "Renamed in Finder");
  assert.equal(await projectStore.projectFolderPath(project.projectId), renamedFolderPath);

  // The chat folder moved with it: the chat store finds it by its identity, still in the project.
  const foundChat = await chatStore.getChatSummary(chat.sessionId);
  assert.equal(foundChat.folderPath, path.join(renamedFolderPath, "chats", chat.sessionId));
  assert.equal(foundChat.projectId, project.projectId);
  assert.equal(foundChat.displayTitle, "what is slow start?");
  assert.equal((await chatStore.readMessages(chat.sessionId)).length, 1);

  // And a chat folder renamed inside the project's chats/.
  await fs.rename(foundChat.folderPath, path.join(renamedFolderPath, "chats", "Slow start questions"));
  const renamedChat = (await chatStore.listChats()).find((listedChat) => listedChat.sessionId === chat.sessionId);
  assert.equal(renamedChat?.displayTitle, "Slow start questions");
  assert.equal(renamedChat?.projectId, project.projectId);
});

test("projectIdForChatFolder: only a chat folder directly in a project's chats/ belongs to it", async (testContext) => {
  const { projectsRootDirectory, chatsRootDirectory, projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const ungroupedChat = await chatStore.createChat();
  assert.equal(ungroupedChat.projectId, null);
  assert.equal(path.dirname(ungroupedChat.folderPath), chatsRootDirectory);

  assert.equal(projectStore.projectIdForChatFolder(path.join(project.folderPath, "chats", "anything")), project.projectId);
  assert.equal(projectStore.projectIdForChatFolder(path.join(project.folderPath, "lessons", "anything")), null);
  assert.equal(projectStore.projectIdForChatFolder(path.join(project.folderPath, "chats", "a", "b")), null);
  assert.equal(projectStore.projectIdForChatFolder(path.join(chatsRootDirectory, "x")), null);
  // A folder that looks like a project but has no identity file isn't one.
  await fs.mkdir(path.join(projectsRootDirectory, "Not a project", "chats", "x"), { recursive: true });
  assert.equal(projectStore.projectIdForChatFolder(path.join(projectsRootDirectory, "Not a project", "chats", "x")), null);
});

test("links: a folder is linked once and IDs count up; files and the project's own folders can't be linked", async (testContext) => {
  const { rootDirectory, projectStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const vaultFolderPath = path.join(rootDirectory, "vault", "Networks notes");
  const otherFolderPath = path.join(rootDirectory, "vault", "Exam prep");
  await fs.mkdir(vaultFolderPath, { recursive: true });
  await fs.mkdir(otherFolderPath, { recursive: true });
  await fs.writeFile(path.join(rootDirectory, "vault", "a note.md"), "# A note");

  const firstLink = await projectStore.addLink(project.projectId, vaultFolderPath);
  assert.deepEqual(firstLink, { linkId: "l1", path: vaultFolderPath, title: "Networks notes" });
  assert.deepEqual(await projectStore.addLink(project.projectId, `${vaultFolderPath}/`), firstLink);
  assert.equal((await projectStore.addLink(project.projectId, otherFolderPath)).linkId, "l2");
  assert.deepEqual((await projectStore.listLinks(project.projectId)).map((link) => link.linkId), ["l1", "l2"]);
  assert.deepEqual((await readJson(path.join(project.folderPath, "links.json"))).links.length, 2);

  await assert.rejects(projectStore.addLink(project.projectId, path.join(rootDirectory, "vault", "a note.md")), /is a file/);
  await assert.rejects(projectStore.addLink(project.projectId, path.join(rootDirectory, "missing")), /no folder/);
  await assert.rejects(projectStore.addLink(project.projectId, path.join(project.folderPath, "materials")), /inside the subject's folder/);
  await assert.rejects(projectStore.addLink(project.projectId, rootDirectory), /holds the subject's own folder/);
});

test("lesson folders are \"NNN Title\" and a number is never reused, even after a folder is deleted", async (testContext) => {
  const { projectStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");

  const firstLesson = await projectStore.createLessonFolder(project.projectId, "TCP congestion control");
  assert.equal(firstLesson.folderName, "001 TCP congestion control");
  assert.equal(firstLesson.folderPath, path.join(await projectStore.lessonsDirectory(project.projectId), "001 TCP congestion control"));
  assert.ok((await fs.stat(firstLesson.folderPath)).isDirectory());
  const secondLesson = await projectStore.createLessonFolder(project.projectId, "Slow start: only/this");
  assert.equal(secondLesson.folderName, "002 Slow start only this");
  assert.equal((await projectStore.createLessonFolder(project.projectId, " : ")).folderName, "003 Lesson");

  await fs.rm(path.join(await projectStore.lessonsDirectory(project.projectId), "003 Lesson"), { recursive: true });
  await fs.rm(secondLesson.folderPath, { recursive: true });
  const lessonsAtOnce = await Promise.all(["Routing", "BGP", "DNS"].map((title) => projectStore.createLessonFolder(project.projectId, title)));
  assert.deepEqual(lessonsAtOnce.map((lesson) => lesson.folderName), ["004 Routing", "005 BGP", "006 DNS"]);

  assert.equal(await projectStore.lessonFolderPath(project.projectId, "005 BGP"), lessonsAtOnce[1].folderPath);
  await assert.rejects(projectStore.lessonFolderPath(project.projectId, "../chats"), /Not a lesson folder name/);
  await assert.rejects(projectStore.lessonFolderPath(project.projectId, ".."), /Not a lesson folder name/);
  // Without injected counters, the summary counts the lesson folders itself.
  assert.equal((await projectStore.getProject(project.projectId)).lessonCount, 4);
});

test("learner notes are kept oldest first; a limit returns the newest, still newest last", async (testContext) => {
  const { projectStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  assert.deepEqual(await projectStore.readLearnerNotes(project.projectId), []);
  await Promise.all(
    ["slow start", "ssthresh", "fast retransmit"].map((concept, noteIndex) =>
      projectStore.addLearnerNote(project.projectId, {
        at: `2026-11-0${noteIndex + 1}T10:00:00.000Z`,
        lessonId: "lesson-1",
        unitTitle: "Check: congestion window",
        concept: `  ${concept}  `,
        note: `Mixed up ${concept}.`,
      }),
    ),
  );
  const allNotes = await projectStore.readLearnerNotes(project.projectId);
  assert.deepEqual(allNotes.map((note) => note.concept), ["slow start", "ssthresh", "fast retransmit"]);
  assert.deepEqual((await projectStore.readLearnerNotes(project.projectId, 2)).map((note) => note.concept), ["ssthresh", "fast retransmit"]);
  assert.deepEqual(await projectStore.readLearnerNotes(project.projectId, 0), []);
  assert.equal((await readJson(path.join(project.folderPath, "learner-notes.json"))).formatVersion, 1);
  await assert.rejects(projectStore.addLearnerNote(project.projectId, { at: "", lessonId: null, unitTitle: null, concept: " ", note: "" }), /needs a concept/);
});

test("the summary's counts come from the injected counters", async (testContext) => {
  const { projectStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  projectStore.setCounters({
    materialCount: async (projectId) => (projectId === project.projectId ? 7 : 0),
    chatCount: async () => 3,
    lessonCount: async () => 2,
  });
  const summary = await projectStore.getProject(project.projectId);
  assert.deepEqual([summary.materialCount, summary.chatCount, summary.lessonCount], [7, 3, 2]);
});

// MARK: - Chats in projects

test("a chat moves into a project and back out, keeping its messages, read state and title", async (testContext) => {
  const { chatsRootDirectory, projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const projectChatsDirectory = await projectStore.projectChatsDirectory(project.projectId);
  const chat = await chatStore.createChat();
  await chatStore.appendMessage(chat.sessionId, { role: "user", text: "explain slow start", inputMode: "typed", timestamp: new Date().toISOString() });
  await chatStore.renameChat(chat.sessionId, "Slow start");

  const movedChat = await chatStore.moveChat(chat.sessionId, projectChatsDirectory);
  assert.equal(movedChat.folderPath, path.join(projectChatsDirectory, "Slow start"));
  assert.equal(movedChat.projectId, project.projectId);
  assert.equal(movedChat.displayTitle, "Slow start");
  assert.equal(await pathExists(path.join(chatsRootDirectory, "Slow start")), false);
  assert.deepEqual((await chatStore.readMessages(chat.sessionId)).map((message) => message.text), ["explain slow start"]);
  assert.equal((await chatStore.listChats()).find((listedChat) => listedChat.sessionId === chat.sessionId)?.projectId, project.projectId);
  // Moving to where it already is changes nothing.
  assert.equal((await chatStore.moveChat(chat.sessionId, projectChatsDirectory)).folderPath, movedChat.folderPath);

  // Back out, beside an ungrouped chat that took the same name meanwhile: " 2".
  const otherChat = await chatStore.createChat();
  await chatStore.renameChat(otherChat.sessionId, "Slow start");
  const movedBackChat = await chatStore.moveChat(chat.sessionId, chatsRootDirectory);
  assert.equal(movedBackChat.folderPath, path.join(chatsRootDirectory, "Slow start 2"));
  assert.equal(movedBackChat.projectId, null);
  assert.equal(movedBackChat.lastReadAt, movedChat.lastReadAt);
});

test("chats can't be created in or moved to a folder the rescan doesn't look in", async (testContext) => {
  const { rootDirectory, projectsRootDirectory, projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const chat = await chatStore.createChat();
  await assert.rejects(chatStore.moveChat(chat.sessionId, path.join(rootDirectory, "elsewhere")), /can only live in/);
  await assert.rejects(chatStore.moveChat(chat.sessionId, path.join(project.folderPath, "lessons")), /can only live in/);
  await assert.rejects(chatStore.createChat({ chatsDirectory: path.join(project.folderPath, "chats", "nested") }), /can only live in/);
  // A project folder that doesn't exist isn't created by a move.
  await assert.rejects(chatStore.moveChat(chat.sessionId, path.join(projectsRootDirectory, "Missing", "chats")), /No subject folder/);
  assert.equal(await pathExists(path.join(projectsRootDirectory, "Missing")), false);
  assert.equal((await chatStore.getChatSummary(chat.sessionId)).folderPath, chat.folderPath);
});

test("a lost chat index is rebuilt from the ungrouped chats and every project's chats", async (testContext) => {
  const { projectsRootDirectory, chatsRootDirectory, chatIndexFilePath, projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const projectChat = await chatStore.createChat({ chatsDirectory: await projectStore.projectChatsDirectory(project.projectId) });
  const ungroupedChat = await chatStore.createChat();
  await fs.rm(chatIndexFilePath);

  const freshProjectStore = new ProjectStore(projectsRootDirectory);
  const freshChatStore = new ChatStore(chatsRootDirectory, chatIndexFilePath, {
    projectsRootDirectory,
    projectIdForChatFolder: (chatFolderPath) => freshProjectStore.projectIdForChatFolder(chatFolderPath),
  });
  await freshChatStore.initialize();
  const chatsBySessionId = new Map((await freshChatStore.listChats()).map((chat) => [chat.sessionId, chat]));
  assert.equal(chatsBySessionId.get(projectChat.sessionId)?.projectId, project.projectId);
  assert.equal(chatsBySessionId.get(projectChat.sessionId)?.folderPath, projectChat.folderPath);
  assert.equal(chatsBySessionId.get(ungroupedChat.sessionId)?.projectId, null);
  assert.equal(chatsBySessionId.size, 2);
});

test("a chat folder copied in Finder doesn't steal the chat from the original", async (testContext) => {
  const { projectStore, chatStore } = await makeStores(testContext);
  const project = await projectStore.createProject("Networks");
  const chat = await chatStore.createChat();
  await fs.cp(chat.folderPath, path.join(await projectStore.projectChatsDirectory(project.projectId), "copy"), { recursive: true });
  for (let scan = 0; scan < 2; scan++) {
    const listedChat = (await chatStore.listChats()).find((candidate) => candidate.sessionId === chat.sessionId);
    assert.equal(listedChat?.folderPath, chat.folderPath);
    assert.equal(listedChat?.projectId, null);
  }
});
