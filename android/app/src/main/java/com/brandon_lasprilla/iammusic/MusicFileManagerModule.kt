package com.brandon_lasprilla.iammusic

import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.documentfile.provider.DocumentFile
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.mpatric.mp3agic.ID3v24Tag
import com.mpatric.mp3agic.Mp3File
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

class MusicFileManagerModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "MusicFileManager"

  @ReactMethod
  fun listDirectory(uriString: String, promise: Promise) {
    try {
      val directory = directory(uriString)
      if (!directory.exists() || !directory.isDirectory) {
        throw IOException("The selected music folder is no longer available.")
      }
      val result = Arguments.createArray()
      val parentUri = Uri.parse(uriString)
      val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
        parentUri,
        documentId(parentUri)
      )
      val cursor = reactContext.contentResolver.query(
        childrenUri,
        arrayOf(
          Document.COLUMN_DOCUMENT_ID,
          Document.COLUMN_DISPLAY_NAME,
          Document.COLUMN_MIME_TYPE,
          Document.COLUMN_SIZE,
          Document.COLUMN_LAST_MODIFIED
        ),
        null,
        null,
        null
      ) ?: throw IOException("This storage provider could not read the selected folder.")
      cursor.use {
        val idColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID)
        val nameColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME)
        val mimeColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE)
        val sizeColumn = cursor.getColumnIndex(Document.COLUMN_SIZE)
        val modifiedColumn = cursor.getColumnIndex(Document.COLUMN_LAST_MODIFIED)
        while (cursor.moveToNext()) {
          val name = cursor.getString(nameColumn) ?: continue
          val mime = cursor.getString(mimeColumn)
          val isDirectory = mime == Document.MIME_TYPE_DIR
          val isMusic = mime.orEmpty().startsWith("audio/", true) ||
            name.endsWith(".mp3", true) || name.endsWith(".wav", true)
          if (isDirectory || isMusic) {
            val childUri = DocumentsContract.buildDocumentUriUsingTree(
              parentUri,
              cursor.getString(idColumn)
            )
            val item = Arguments.createMap()
            item.putString("name", name)
            item.putString("uri", childUri.toString())
            item.putBoolean("isDirectory", isDirectory)
            item.putDouble("size", if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) cursor.getLong(sizeColumn).toDouble() else 0.0)
            item.putDouble("lastModified", if (modifiedColumn >= 0 && !cursor.isNull(modifiedColumn)) cursor.getLong(modifiedColumn).toDouble() else 0.0)
            item.putString("mimeType", mime)
            item.putBoolean(
              "isSupportedMusicFile",
              name.endsWith(".mp3", true) || name.endsWith(".wav", true)
            )
            result.pushMap(item)
          }
        }
      }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("MUSIC_FOLDER_LIST_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun getFileInfo(fileUri: String, promise: Promise) {
    try {
      val uri = Uri.parse(fileUri)
      if (uri.scheme != "content") throw IOException("A SAF file permission is required.")
      val cursor = reactContext.contentResolver.query(
        uri,
        arrayOf(
          Document.COLUMN_DISPLAY_NAME,
          Document.COLUMN_MIME_TYPE,
          Document.COLUMN_SIZE,
          Document.COLUMN_LAST_MODIFIED,
          Document.COLUMN_FLAGS
        ),
        null,
        null,
        null
      ) ?: throw IOException("This storage provider could not read file information.")
      val result = Arguments.createMap()
      cursor.use {
        if (!cursor.moveToFirst()) throw IOException("The file is no longer available.")
        val name = cursor.getString(cursor.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME))
        val mime = cursor.getString(cursor.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE))
        val sizeColumn = cursor.getColumnIndex(Document.COLUMN_SIZE)
        val modifiedColumn = cursor.getColumnIndex(Document.COLUMN_LAST_MODIFIED)
        val flagsColumn = cursor.getColumnIndex(Document.COLUMN_FLAGS)
        val flags = if (flagsColumn >= 0 && !cursor.isNull(flagsColumn)) {
          cursor.getLong(flagsColumn)
        } else {
          0L
        }
        result.putString("name", name)
        result.putString("mimeType", mime)
        result.putDouble(
          "size",
          if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) cursor.getLong(sizeColumn).toDouble() else 0.0
        )
        result.putDouble(
          "lastModified",
          if (modifiedColumn >= 0 && !cursor.isNull(modifiedColumn)) cursor.getLong(modifiedColumn).toDouble() else 0.0
        )
        result.putBoolean(
          "providerSupportsWrite",
          flags and Document.FLAG_SUPPORTS_WRITE.toLong() != 0L
        )
      }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("MUSIC_FILE_INFO_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun createFolder(parentUri: String, name: String, promise: Promise) {
    try {
      val safeName = validateName(name)
      directory(parentUri)
      val parent = Uri.parse(parentUri)
      if (findChild(parent, safeName) != null) {
        throw IOException("An item with that name already exists.")
      }
      val created = DocumentsContract.createDocument(
        reactContext.contentResolver,
        parent,
        Document.MIME_TYPE_DIR,
        safeName
      ) ?: throw IOException("This storage provider did not allow creating the folder.")
      promise.resolve(created.toString())
    } catch (error: Exception) {
      promise.reject("MUSIC_FOLDER_CREATE_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun renameFile(
    fileUri: String,
    parentUri: String,
    requestedName: String,
    promise: Promise
  ) {
    try {
      val file = musicFile(fileUri)
      val oldName = file.name ?: throw IOException("The file has no name.")
      val extension = oldName.substringAfterLast('.', "")
      val requested = validateName(requestedName)
      val newName = if (extension.isNotEmpty() &&
        !requested.endsWith(".$extension", true)
      ) "$requested.$extension" else requested
      if (newName == oldName) {
        promise.resolve(file.uri.toString())
        return
      }
      val parent = Uri.parse(parentUri)
      val existing = findChild(parent, newName)
      if (existing != null && documentId(existing) != documentId(file.uri)) {
        throw IOException("The current folder already contains a file with that name.")
      }
      val renamed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
        DocumentsContract.renameDocument(
          reactContext.contentResolver,
          file.uri,
          newName
        )
      } else {
        null
      }
      if (renamed == null && !file.renameTo(newName)) {
        throw IOException("This storage provider does not allow renaming this file.")
      }
      val renamedUri = renamed ?: findChild(parent, newName)
        ?: throw IOException("The renamed file could not be located.")
      val resultUri = treeScopedUri(renamedUri, parent)
      promise.resolve(resultUri.toString())
    } catch (error: Exception) {
      promise.reject("MUSIC_FILE_RENAME_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun moveFile(
    fileUri: String,
    sourceParentUri: String,
    targetParentUri: String,
    promise: Promise
  ) {
    try {
      val source = musicFile(fileUri)
      val sourceParent = directory(sourceParentUri)
      val targetParent = directory(targetParentUri)
      val name = source.name ?: throw IOException("The file has no name.")
      if (findChild(Uri.parse(targetParentUri), name) != null) {
        throw IOException("The destination already contains a file with that name.")
      }
      val moved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        try {
          DocumentsContract.moveDocument(
            reactContext.contentResolver,
            source.uri,
            sourceParent.uri,
            targetParent.uri
          )
        } catch (_: Exception) {
          null
        }
      } else {
        null
      }
      val targetParentUriParsed = Uri.parse(targetParentUri)
      val resultingUri = treeScopedUri(
        moved ?: copyThenDelete(source, targetParentUriParsed, name),
        targetParentUriParsed
      )
      promise.resolve(resultingUri.toString())
    } catch (error: Exception) {
      promise.reject("MUSIC_FILE_MOVE_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun deleteFile(fileUri: String, promise: Promise) {
    try {
      val file = musicFile(fileUri)
      if (!DocumentsContract.deleteDocument(
          reactContext.contentResolver,
          Uri.parse(fileUri)
        )
      ) {
        throw IOException("This storage provider did not allow deleting this file.")
      }
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("MUSIC_FILE_DELETE_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun readMp3Metadata(fileUri: String, promise: Promise) {
    var temporaryFile: File? = null
    try {
      val temp = File.createTempFile("iammusic-read-", ".mp3", reactContext.cacheDir)
      temporaryFile = temp
      val source = musicFile(fileUri)
      if (!source.name.orEmpty().endsWith(".mp3", true)) {
        throw IOException("Embedded metadata editing is currently supported for MP3 only.")
      }
      openInput(source.uri).use { input ->
        FileOutputStream(temp).use { output -> input.copyTo(output) }
      }
      val mp3 = Mp3File(temp.absolutePath)
      val v2 = if (mp3.hasId3v2Tag()) mp3.id3v2Tag else null
      val v1 = if (mp3.hasId3v1Tag()) mp3.id3v1Tag else null
      val result = Arguments.createMap()
      result.putString("title", v2?.title ?: v1?.title ?: "")
      result.putString("artist", v2?.artist ?: v1?.artist ?: "")
      result.putString("album", v2?.album ?: v1?.album ?: "")
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("MUSIC_METADATA_READ_FAILED", error.message, error)
    } finally {
      temporaryFile?.delete()
    }
  }

  @ReactMethod
  fun writeMp3Metadata(
    fileUri: String,
    title: String,
    artist: String,
    album: String,
    artworkUri: String?,
    promise: Promise
  ) {
    val temporaryFiles = mutableListOf<File>()
    try {
      val source = musicFile(fileUri)
      if (!source.name.orEmpty().endsWith(".mp3", true)) {
        throw IOException("Embedded metadata editing is currently supported for MP3 only.")
      }
      val inputCopy = File.createTempFile("iammusic-source-", ".mp3", reactContext.cacheDir)
      val editedCopy = File.createTempFile("iammusic-edited-", ".mp3", reactContext.cacheDir)
      val backup = File.createTempFile("iammusic-backup-", ".mp3", reactContext.cacheDir)
      val verifyCopy = File.createTempFile("iammusic-verify-", ".mp3", reactContext.cacheDir)
      temporaryFiles.addAll(listOf(inputCopy, editedCopy, backup, verifyCopy))

      openInput(source.uri).use { input ->
        FileOutputStream(inputCopy).use { output -> input.copyTo(output) }
      }
      FileInputStream(inputCopy).use { input ->
        FileOutputStream(backup).use { output -> input.copyTo(output) }
      }

      val mp3 = Mp3File(inputCopy.absolutePath)
      val existingTag = if (mp3.hasId3v2Tag()) mp3.id3v2Tag else null
      val originalArtwork = existingTag?.albumImage?.copyOf()
      val tag = existingTag ?: ID3v24Tag()
      tag.setTitle(title)
      tag.setArtist(artist)
      tag.setAlbum(album)
      var selectedArtwork: ByteArray? = null
      if (mp3.hasId3v1Tag()) {
        setId3v1FieldIfRepresentable(title) { mp3.id3v1Tag.title = it }
        setId3v1FieldIfRepresentable(artist) { mp3.id3v1Tag.artist = it }
        setId3v1FieldIfRepresentable(album) { mp3.id3v1Tag.album = it }
      }
      if (artworkUri != null) {
        val artwork = readArtwork(Uri.parse(artworkUri))
        selectedArtwork = artwork.first
        tag.setAlbumImage(artwork.first, artwork.second)
      }
      mp3.id3v2Tag = tag
      mp3.save(editedCopy.absolutePath)

      val check = Mp3File(editedCopy.absolutePath)
      val checkTag = check.id3v2Tag
        ?: throw IOException("The MP3 tag could not be verified after writing.")
      verifyMetadata(checkTag.title, checkTag.artist, checkTag.album, title, artist, album)
      verifyArtwork(checkTag.albumImage, selectedArtwork ?: originalArtwork)

      try {
        openOutput(source.uri).use { output ->
          FileInputStream(editedCopy).use { input -> input.copyTo(output) }
        }
        openInput(source.uri).use { input ->
          FileOutputStream(verifyCopy).use { output -> input.copyTo(output) }
        }
        val persistedTag = Mp3File(verifyCopy.absolutePath).id3v2Tag
          ?: throw IOException("The updated file could not be verified after writing.")
        verifyMetadata(persistedTag.title, persistedTag.artist, persistedTag.album, title, artist, album)
        verifyArtwork(persistedTag.albumImage, selectedArtwork ?: originalArtwork)
      } catch (writeError: Exception) {
        try {
          openOutput(source.uri).use { output ->
            FileInputStream(backup).use { input -> input.copyTo(output) }
          }
        } catch (restoreError: Exception) {
          throw IOException(
            "The write failed and the original file could not be restored: ${restoreError.message}",
            writeError
          )
        }
        throw writeError
      }
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("MUSIC_METADATA_WRITE_FAILED", error.message, error)
    } finally {
      temporaryFiles.forEach { it.delete() }
    }
  }

  private fun verifyMetadata(
    actualTitle: String?,
    actualArtist: String?,
    actualAlbum: String?,
    title: String,
    artist: String,
    album: String
  ) {
    val failedFields = Mp3MetadataVerifier.failedFields(
      RequestedMp3Metadata(title, artist, album),
      ReadMp3Metadata(actualTitle, actualArtist, actualAlbum)
    )
    if (failedFields.isNotEmpty()) {
      throw IOException(
        "${failedFields.joinToString(", ")} failed verification after writing. Check that the selected storage provider allows MP3 updates, then retry."
      )
    }
  }

  private fun verifyArtwork(actual: ByteArray?, expected: ByteArray?) {
    if (expected != null && actual?.contentEquals(expected) != true) {
      throw IOException(
        "Album artwork failed verification after writing. The previous artwork was restored where possible."
      )
    }
  }

  private fun setId3v1FieldIfRepresentable(value: String, update: (String) -> Unit) {
    if (value.length <= 30 && value.all { it.code <= 0xFF }) update(value)
  }

  private fun directory(uriString: String): DocumentFile {
    val uri = Uri.parse(uriString)
    if (uri.scheme != "content") throw IOException("A SAF folder permission is required.")
    val documentUri = if (uri.pathSegments.contains("document")) {
      uri
    } else {
      DocumentsContract.buildDocumentUriUsingTree(uri, documentId(uri))
    }
    val directory = DocumentFile.fromSingleUri(reactContext, documentUri)
      ?: throw IOException("The folder is outside the granted music directory.")
    if (!directory.exists() || !directory.isDirectory) {
      throw IOException("This location is not an accessible folder.")
    }
    return directory
  }

  private fun documentId(uri: Uri): String =
    if (uri.pathSegments.contains("document")) {
      DocumentsContract.getDocumentId(uri)
    } else {
      DocumentsContract.getTreeDocumentId(uri)
    }

  private fun treeScopedUri(uri: Uri, treeUri: Uri): Uri =
    DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId(uri))

  private fun findChild(parentUri: Uri, name: String): Uri? {
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
      parentUri,
      documentId(parentUri)
    )
    val cursor = reactContext.contentResolver.query(
      childrenUri,
      arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME),
      null,
      null,
      null
    ) ?: throw IOException("This storage provider could not check for duplicate names.")
    cursor.use {
      val idColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID)
      val nameColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME)
      while (cursor.moveToNext()) {
        if (cursor.getString(nameColumn) == name) {
          return DocumentsContract.buildDocumentUriUsingTree(
            parentUri,
            cursor.getString(idColumn)
          )
        }
      }
    }
    return null
  }

  private fun musicFile(uriString: String): DocumentFile {
    val uri = Uri.parse(uriString)
    if (uri.scheme != "content") throw IOException("A SAF music file is required.")
    val file = DocumentFile.fromSingleUri(reactContext, uri)
      ?: throw IOException("The music file is no longer available.")
    val name = file.name.orEmpty()
    if (!file.exists() || !file.isFile ||
      !(name.endsWith(".mp3", true) || name.endsWith(".wav", true))
    ) {
      throw IOException("Only MP3 and WAV music files can be managed here.")
    }
    return file
  }

  private fun validateName(name: String): String {
    val value = name.trim()
    if (value.isEmpty() || value == "." || value == ".." ||
      value.contains('/') || value.contains('\\') || value.contains('\u0000')
    ) {
      throw IOException("Enter a valid name without path separators.")
    }
    return value
  }

  private fun copyThenDelete(
    source: DocumentFile,
    targetParentUri: Uri,
    name: String
  ): Uri {
    val target = DocumentsContract.createDocument(
      reactContext.contentResolver,
      targetParentUri,
      source.type ?: "application/octet-stream",
      name
    ) ?: throw IOException("This storage provider did not allow creating the destination file.")
    try {
      val sourceDigest = MessageDigest.getInstance("SHA-256")
      val copied = openInput(source.uri).use { input ->
        reactContext.contentResolver.openOutputStream(target, "w")?.use { output ->
          val buffer = ByteArray(16 * 1024)
          var total = 0L
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            sourceDigest.update(buffer, 0, count)
            output.write(buffer, 0, count)
            total += count
          }
          total
        } ?: throw IOException("The destination file cannot be written.")
      }
      val destinationDigest = MessageDigest.getInstance("SHA-256")
      val verifiedBytes = openInput(target).use { input ->
        val buffer = ByteArray(16 * 1024)
        var total = 0L
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          destinationDigest.update(buffer, 0, count)
          total += count
        }
        total
      }
      if (copied != verifiedBytes ||
        !MessageDigest.isEqual(sourceDigest.digest(), destinationDigest.digest())
      ) {
        throw IOException("The destination copy could not be verified; the original file was kept.")
      }
      if (!DocumentsContract.deleteDocument(reactContext.contentResolver, source.uri)) {
        throw IOException("The destination was copied, but the original could not be deleted.")
      }
      return treeScopedUri(target, targetParentUri)
    } catch (error: Exception) {
      DocumentsContract.deleteDocument(reactContext.contentResolver, target)
      throw error
    }
  }

  private fun openInput(uri: Uri) =
    reactContext.contentResolver.openInputStream(uri)
      ?: throw IOException("The selected file cannot be read.")

  private fun openOutput(uri: Uri) =
    reactContext.contentResolver.openOutputStream(uri, "wt")
      ?: throw IOException("The selected file cannot be written.")

  private fun readArtwork(uri: Uri): Pair<ByteArray, String> {
    val bytes = openInput(uri).use { input ->
      val output = java.io.ByteArrayOutputStream()
      val buffer = ByteArray(8192)
      var total = 0
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        total += count
        if (total > 15 * 1024 * 1024) {
          throw IOException("Choose artwork smaller than 15 MB.")
        }
        output.write(buffer, 0, count)
      }
      output.toByteArray()
    }
    if (bytes.isEmpty()) throw IOException("The selected artwork is empty.")
    val mime = reactContext.contentResolver.getType(uri)
      ?: when (uri.lastPathSegment?.substringAfterLast('.', "")?.lowercase()) {
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        else -> throw IOException("Choose a JPEG or PNG image.")
      }
    if (mime != "image/jpeg" && mime != "image/png") {
      throw IOException("Choose a JPEG or PNG image.")
    }
    return Pair(bytes, mime)
  }
}

class MusicFileManagerPackage : com.facebook.react.ReactPackage {
  override fun createNativeModules(
    reactContext: ReactApplicationContext
  ): List<com.facebook.react.bridge.NativeModule> =
    listOf(MusicFileManagerModule(reactContext))

  override fun createViewManagers(
    reactContext: ReactApplicationContext
  ): List<com.facebook.react.uimanager.ViewManager<*, *>> = emptyList()
}
