# Body models

Imported character bodies (e.g. from TripoAI), used instead of the generated body when
the sandbox is opened with `?model=<name>`. That loads `models/<name>.glb` and, if
present, `models/<name>.json` for its settings. Without `?model=` (or with
`?model=procedural`) the generated body is used, exactly as before.

`stand-in.glb` is a rough test model made by `scripts/make-standin.ts`.

## What to ask the generator for

- **A blank head, no face.** The face is drawn and animated by the game. A separate
  head mesh, or just a sphere, is ideal: it's cut off at the neck and replaced by the
  squishy goo head, which carries the face, hair and hats.
- **Standing, facing forward, legs a little apart**, with the arms either hanging a
  little out from the body or held straight out (a T-pose). A T-pose's arms are bent
  down to hang at the shoulders, and its proportions are measured from its shape.
- **Symmetrical, one watertight mesh, no clothes or accessories.**
- **Plain flat colour, no baked lighting.** Textures are ignored; the tenant's
  material colours it, so tenants can be any colour and wear painted clothes.
- **5,000–15,000 triangles.** 13 tenants share the screen.
- **.glb, uncompressed** (no Draco or meshopt). Its own rig, if any, is ignored.

## A prepared body (the tenant model: recommended)

For a T-pose model whose torso and legs you like, prepare it once, offline:

```bash
npx tsx scripts/prepare-tenant.ts public/models/tenant-tpose.glb
```

That writes `tenant-tpose.tenant.json` beside it: the model's torso and legs as a smooth
distance grid, with its head and T-pose arms left out. `?model=tenant-tpose` then uses it
(it wins over the importer below): the torso and legs from the model, balloon arms and
the goo head from `src/ragdoll/sculpt.ts`, meshed as one sealed surface, so there's no
neck seam and the arms are the same every time. How it all fits is at the top of sculpt.ts.

The arms, head and chest are set by the **Tenant body** sliders in the sandbox panel,
measured off the drawing in `source/reference/tenant/alts-01`. To compare against the
drawing from the front, side, back and 3/4, open `/lookbook.html?model=tenant-tpose`.
To keep slider changes, copy them from the panel into `public/models/<name>.look.json`.

## Bringing one in (the importer: any other model)

1. Put it here as `public/models/tenant.glb` (any name).
2. Check it:

   ```bash
   npx tsx scripts/inspect-model.ts public/models/tenant.glb
   ```

   It lists what's in the file, how it measures up to the brief, the landmarks it
   found (feet, crotch, shoulders, neck, top), the arm and leg angles, and a profile.
3. If a landmark or angle is off, override it in `public/models/tenant.json`:

   ```json
   { "yaw": 180, "landmarks": { "neck": 1.02 }, "armAngle": 25, "legAngle": 5, "head": "goo" }
   ```

4. Test it: `npx tsx scripts/bodymodel.ts public/models/tenant.glb`
5. See it: open the sandbox with `?model=tenant`.

How the fitting works is described at the top of `src/ragdoll/bodyModel.ts`.

## Rigging it with Mixamo (free, in the browser)

An auto-rigger gives the model a skeleton and skin weights made for bending, which
deform better than the ones the importer works out itself.

1. Make the file to upload: one continuous mesh, as OBJ (Mixamo doesn't take GLB).
   Use an unsegmented export, so the mesh isn't cut into parts:

   ```bash
   npx tsx scripts/export-obj.ts "public/models/<unsegmented>.glb" source/rigging/tenant-for-mixamo.obj
   ```

2. Go to mixamo.com, sign in with a free Adobe account, and choose **Upload
   Character**. Pick the OBJ.
3. If it asks, set the orientation so the character stands up facing you.
4. Place the markers: **chin** at the bottom of the head (where it meets the body),
   **wrists** at the arm tips, **elbows** halfway down the arms, **knees** where the
   knees should bend, **groin** between the legs. Skeleton LOD: **No fingers**.
   Then **Next**, and wait for it to rig.
5. Check it moves sensibly in the preview, then **Next** and **Finish**.
6. **Download**: Format **FBX Binary (.fbx)**, Pose **T-pose** (or the default),
   without animation. Save it as `public/models/tenant-rigged.fbx`.
7. Open the sandbox with `?model=tenant-rigged`. A rigged single mesh uses its own
   weights; add `&weights=ours` to compare with the importer's.

Model files (`.glb`, `.fbx`, `.json`) in this folder stay local: git ignores them.
