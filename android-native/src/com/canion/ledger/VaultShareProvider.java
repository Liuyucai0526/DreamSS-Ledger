package com.canion.ledger;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * Lightweight zero-dependency ContentProvider for sharing .flvault / .csv backups
 * to WeChat / File Manager and receiving full-resolution Camera capture photos.
 */
public class VaultShareProvider extends ContentProvider {
    public static final String AUTHORITY = "com.canion.ledger.fileprovider";

    public static File getSharedDir(android.content.Context ctx) {
        File dir = new File(ctx.getCacheDir(), "shared");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static Uri buildUriForFile(String fileName) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath(fileName)
                .build();
    }

    private File resolveSafeFile(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || name.trim().isEmpty()) {
            throw new FileNotFoundException("Invalid URI segment");
        }
        File sharedDir = getSharedDir(getContext());
        File target = new File(sharedDir, name);
        try {
            String baseCanon = sharedDir.getCanonicalPath();
            String targetCanon = target.getCanonicalPath();
            if (!targetCanon.startsWith(baseCanon)) {
                throw new SecurityException("Path traversal blocked");
            }
        } catch (IOException e) {
            throw new FileNotFoundException("Failed to resolve canonical path");
        }
        return target;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File file;
        try {
            file = resolveSafeFile(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        if (projection == null) {
            projection = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        }
        String[] cols = new String[projection.length];
        Object[] values = new Object[projection.length];
        int idx = 0;
        for (String col : projection) {
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                cols[idx] = OpenableColumns.DISPLAY_NAME;
                values[idx++] = file.getName();
            } else if (OpenableColumns.SIZE.equals(col)) {
                cols[idx] = OpenableColumns.SIZE;
                values[idx++] = file.exists() ? file.length() : 0L;
            }
        }
        String[] finalCols = new String[idx];
        Object[] finalVals = new Object[idx];
        System.arraycopy(cols, 0, finalCols, 0, idx);
        System.arraycopy(values, 0, finalVals, 0, idx);

        MatrixCursor cursor = new MatrixCursor(finalCols, 1);
        cursor.addRow(finalVals);
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        String name = uri.getLastPathSegment();
        if (name != null) {
            if (name.endsWith(".flvault")) return "application/octet-stream";
            if (name.endsWith(".csv")) return "text/csv";
            int dot = name.lastIndexOf('.');
            if (dot >= 0) {
                String ext = name.substring(dot + 1).toLowerCase();
                String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mime != null) return mime;
            }
        }
        return "application/octet-stream";
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolveSafeFile(uri);
        int modeBits = ParcelFileDescriptor.MODE_READ_ONLY;
        if ("w".equals(mode) || "wt".equals(mode)) {
            modeBits = ParcelFileDescriptor.MODE_WRITE_ONLY
                    | ParcelFileDescriptor.MODE_CREATE
                    | ParcelFileDescriptor.MODE_TRUNCATE;
        } else if ("rw".equals(mode) || "rwt".equals(mode)) {
            modeBits = ParcelFileDescriptor.MODE_READ_WRITE
                    | ParcelFileDescriptor.MODE_CREATE;
        }
        return ParcelFileDescriptor.open(file, modeBits);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }
}
