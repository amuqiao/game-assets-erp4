// The consumer of granted image references (ADR-0042 §6): the model to check them against is the frozen model of the
// module whose generator the Job's call closure reaches; a root of audio asks whether some frozen pair can take them.
import type { AudioService } from "@erp4/mod-audio";
import { AppError, IMAGE_REFERENCES_BASIS_KEY } from "@erp4/platform";
import { defineGame, defineJob, type GameDeclaration, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { consumerOf, grantReferences } from "../../application/attach.ts";
import type { ProductionDeps } from "../../application/ports.ts";

const orchestrated = (type: string, child_types: string[]) =>
  defineJob({
    type,
    title: type,
    description: type,
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    child_types,
    params: z.strictObject({}),
    result: z.unknown(),
    async run() {
      return null;
    },
  });

const game: GameDeclaration = defineGame({
  id: "lab",
  title: "实验",
  errorPrefix: "LAB",
  products: [],
  jobs: [
    orchestrated("lab.pictures", ["lab.inner"]),
    orchestrated("lab.inner", ["images.generate"]),
    orchestrated("lab.sounds", ["audio.generate"]),
    orchestrated("lab.both", ["images.generate", "audio.generate"]),
    orchestrated("lab.none", []),
  ],
});

describe("consumerOf", () => {
  test("the module whose generator the call closure reaches; images unless only audio is reached", () => {
    expect(consumerOf(game, "lab.pictures")).toBe("IMAGES");
    expect(consumerOf(game, "lab.sounds")).toBe("AUDIO");
    expect(consumerOf(game, "lab.both")).toBe("IMAGES");
    expect(consumerOf(game, "lab.none")).toBe("IMAGES");
  });
});

describe("grantReferences", () => {
  const grants = [{ item_id: "i1", sha256: "a".repeat(64) }];
  const checked: string[] = [];
  const deps = {
    images: {
      frozenProvider: async () => ({ provider: "FAKE" as const, model: "fake-flat" }),
      checkModel: (_frozen: unknown, needs: { references: number }) => {
        checked.push(`images:${needs.references}`);
        if (needs.references > 2) throw new AppError("IMAGE_MODEL_UNSUPPORTED");
      },
    },
    audio: {
      frozenProviders: async () => ({
        sfx: null,
        music: { provider: "FAKE" as const, model: "fake-audio" },
        voice: null,
      }),
      canTakeReferences: (_frozen: unknown, count: number) => {
        checked.push(`audio:${count}`);
        return count <= 3;
      },
    } as unknown as Pick<AudioService, "frozenProviders" | "canTakeReferences">,
  } as unknown as ProductionDeps;
  const grant = (largest: number, consumer: "IMAGES" | "AUDIO", inherited = null) =>
    grantReferences({} as never, deps, "lab", grants, largest, inherited, consumer);

  test("a root grants the references and checks the consumer's frozen model, each its own", async () => {
    checked.length = 0;
    expect(await grant(2, "IMAGES")).toEqual({ [IMAGE_REFERENCES_BASIS_KEY]: grants });
    expect(await grant(3, "AUDIO")).toEqual({ [IMAGE_REFERENCES_BASIS_KEY]: grants });
    expect(checked).toEqual(["images:2", "audio:3"]);
  });

  test("more references than the consumer's frozen model takes is refused at admission", async () => {
    await expect(grant(3, "IMAGES")).rejects.toMatchObject({ code: "IMAGE_MODEL_UNSUPPORTED" });
    await expect(grant(4, "AUDIO")).rejects.toMatchObject({ code: "AUDIO_MODEL_UNSUPPORTED" });
  });

  test("under a root that granted already, only a subset is allowed, for either consumer", async () => {
    const inherited = { [IMAGE_REFERENCES_BASIS_KEY]: [{ item_id: "other", sha256: "b".repeat(64) }] } as never;
    await expect(grant(1, "AUDIO", inherited)).rejects.toMatchObject({ code: "IMAGE_REFERENCE_NOT_GRANTED" });
    const same = { [IMAGE_REFERENCES_BASIS_KEY]: grants } as never;
    expect(await grant(1, "AUDIO", same)).toEqual({});
  });
});
