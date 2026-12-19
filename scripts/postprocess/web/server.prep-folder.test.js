const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startServer } = require("./server");

async function main() {
  const repoRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "ths-prep-folder-"),
  );
  const episodesRoot = path.join(repoRoot, "Drive", "Episodes");
  fs.writeFileSync(
    path.join(repoRoot, "postprocess.config.json"),
    JSON.stringify({
      episodesRoot,
      outputRoot: "content/episode",
      timezone: "Europe/London",
    }),
  );

  const server = startServer({
    port: 0,
    lockPath: path.join(repoRoot, "test-server.lock"),
    repoRoot,
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    async function createFolder(payload) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/prep/create-drive-folder`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return { status: response.status, body: await response.json() };
    }

    const created = await createFolder({
      code: "13-08",
      subject: "Cows: <Goats> / Questions?",
    });
    const expectedPath = path.join(
      episodesRoot,
      "13-08 - Cows Goats Questions",
    );
    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.folderPath, expectedPath);
    assert.equal(
      created.body.recordingsPath,
      path.join(expectedPath, "Recordings"),
    );
    assert.ok(fs.statSync(expectedPath).isDirectory());
    assert.ok(fs.statSync(path.join(expectedPath, "Recordings")).isDirectory());

    const duplicate = await createFolder({
      code: "13-08",
      subject: "A different subject",
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.folderPath, expectedPath);
    assert.deepEqual(fs.readdirSync(episodesRoot), [
      "13-08 - Cows Goats Questions",
    ]);

    const invalidCode = await createFolder({
      code: "../13-09",
      subject: "Unsafe code",
    });
    assert.equal(invalidCode.status, 400);

    const emptySubject = await createFolder({ code: "13-09", subject: " " });
    assert.equal(emptySubject.status, 400);

    const unsafeSubject = await createFolder({
      code: "13-09",
      subject: "/\\:*?",
    });
    assert.equal(unsafeSubject.status, 400);
    assert.deepEqual(fs.readdirSync(episodesRoot), [
      "13-08 - Cows Goats Questions",
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }

  console.log("prep folder tests passed");
}

main().catch((error) => {
  console.error("prep folder tests failed:", error.message);
  process.exitCode = 1;
});
