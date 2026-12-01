export interface ImagingReport {
  id: string;
  date: string;
  title: string;
  text: string;
  category: string;
}

export interface ImagingSeries {
  uid: string;
  modality: string;
  description: string | null;
  number: number | null;
  count: number;
  image: boolean;
}

export interface ImagingStudy {
  uid: string;
  date: string;
  description: string | null;
  modalities: string[];
  instances: number | null;
  series: ImagingSeries[];
  reports?: ImagingReport[];
}

export interface ImagingIndex {
  studies: ImagingStudy[];
  reports: ImagingReport[];
}

export interface SeriesMeta {
  study: string;
  series: string;
  modality: string;
  description: string | null;
  study_description: string | null;
  kind: "gray" | "color";
  rows: number;
  cols: number;
  photometric: string | null;
  window: { center: number; width: number } | null;
  pixel_spacing: number[] | null;
  slice_thickness: number | null;
  slices: { instance: string; frame: number; slope: number; intercept: number }[];
  /** A report stored as a PDF inside a DICOM object: each "slice" is a page. */
  document?: boolean;
}
