declare module 'occt-import-js' {
  interface Mesh {
    name: string;
    attributes: { position: { array: number[] } };
    index: { array: number[] };
  }
  interface Result {
    success: boolean;
    meshes: Mesh[];
  }
  interface Parameters {
    linearUnit: 'millimeter';
    linearDeflectionType: 'absolute_value';
    linearDeflection: number;
    angularDeflection: number;
  }
  interface Occt {
    ReadStepFile(content: Uint8Array, parameters: Parameters): Result;
    ReadIgesFile(content: Uint8Array, parameters: Parameters): Result;
  }
  export default function createOcct(options: { locateFile: () => string }): Promise<Occt>;
}
