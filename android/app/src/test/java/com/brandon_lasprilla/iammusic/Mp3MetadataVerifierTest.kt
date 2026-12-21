package com.brandon_lasprilla.iammusic

import org.junit.Assert.assertEquals
import org.junit.Test

class Mp3MetadataVerifierTest {
  @Test
  fun normalizedUnicodeAndWhitespacePassVerification() {
    val requested = RequestedMp3Metadata(" Café ", "Beyoncé", "Album")
    val actual = ReadMp3Metadata("Cafe\u0301", "Beyonce\u0301", "Album")

    assertEquals(emptyList<String>(), Mp3MetadataVerifier.failedFields(requested, actual))
  }

  @Test
  fun reportsTheExactFieldThatFailedVerification() {
    val requested = RequestedMp3Metadata("Title", "Artist", "Album")

    assertEquals(
      listOf("Title"),
      Mp3MetadataVerifier.failedFields(requested, ReadMp3Metadata("Other", "Artist", "Album"))
    )
    assertEquals(
      listOf("Artist"),
      Mp3MetadataVerifier.failedFields(requested, ReadMp3Metadata("Title", "Other", "Album"))
    )
    assertEquals(
      listOf("Album"),
      Mp3MetadataVerifier.failedFields(requested, ReadMp3Metadata("Title", "Artist", "Other"))
    )
    assertEquals(
      listOf("Title", "Artist", "Album"),
      Mp3MetadataVerifier.failedFields(requested, ReadMp3Metadata("Other", "Other", "Other"))
    )
  }
}
