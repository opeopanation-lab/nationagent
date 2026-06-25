-- CreateTable
CREATE TABLE "NoteEmbedding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "chunkIdx" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "vector" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteEmbedding_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "NoteEmbedding_userId_idx" ON "NoteEmbedding"("userId");

-- CreateIndex
CREATE INDEX "NoteEmbedding_noteId_idx" ON "NoteEmbedding"("noteId");
