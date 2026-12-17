type Held = { readonly name: string; readonly file?: File | undefined };

async function sameBytes(left: File, right: File): Promise<boolean> {
  try {
    const [a, b] = await Promise.all([left.arrayBuffer(), right.arrayBuffer()]);
    const other = new Uint8Array(b);
    return new Uint8Array(a).every((byte, index) => byte === other[index]);
  } catch {
    // A file that cannot be read is kept, so sending it says what is wrong.
    return false;
  }
}

function numberedName(name: string, copy: number): string {
  if (copy === 1) return name;
  const dot = name.lastIndexOf(".");
  const end = dot > 0 ? dot : name.length;
  return `${name.slice(0, end)}-${String(copy)}${name.slice(end)}`;
}

/**
 * Picked files with a number added to a name two different files share, since `useAttachments` takes
 * files of one name and size for the same file. The same file keeps its name, to be refused there.
 */
export async function distinctlyNamed(
  held: readonly Held[],
  picked: readonly File[],
): Promise<File[]> {
  const taken = held.flatMap((item) =>
    item.file === undefined ? [] : [item.file],
  );
  const isFree = async (name: string, file: File) => {
    const other = taken.find(
      (each) => each.name === name && each.size === file.size,
    );
    return other === undefined || (await sameBytes(other, file));
  };
  const named: File[] = [];
  for (const file of picked) {
    let copy = 1;
    while (!(await isFree(numberedName(file.name, copy), file))) copy++;
    const { type, lastModified } = file;
    const kept =
      copy === 1
        ? file
        : new File([file], numberedName(file.name, copy), {
            type,
            lastModified,
          });
    taken.push(kept);
    named.push(kept);
  }
  return named;
}
