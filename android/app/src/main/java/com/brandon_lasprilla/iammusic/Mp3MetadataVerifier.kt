package com.brandon_lasprilla.iammusic

import java.text.Normalizer

internal data class RequestedMp3Metadata(
  val title: String,
  val artist: String,
  val album: String
)

internal data class ReadMp3Metadata(
  val title: String?,
  val artist: String?,
  val album: String?
)

internal object Mp3MetadataVerifier {
  fun normalize(value: String?): String =
    Normalizer.normalize(value.orEmpty().trim(), Normalizer.Form.NFC)

  fun failedFields(
    requested: RequestedMp3Metadata,
    actual: ReadMp3Metadata
  ): List<String> = listOfNotNull(
    if (normalize(requested.title) != normalize(actual.title)) "Title" else null,
    if (normalize(requested.artist) != normalize(actual.artist)) "Artist" else null,
    if (normalize(requested.album) != normalize(actual.album)) "Album" else null
  )
}
