package io.github.gaganaweerakoon.studyflow

import java.io.InterruptedIOException
import java.net.Socket

internal class WorkspaceRequest {
    @Volatile private var cancelled = false
    private var socket: Socket? = null

    fun checkActive() {
        if (cancelled || Thread.currentThread().isInterrupted) {
            throw InterruptedIOException("Workspace exchange interrupted.")
        }
    }

    fun <T> whileActive(action: () -> T): T {
        checkActive()
        return action()
    }

    @Synchronized fun attach(socket: Socket) {
        checkActive()
        this.socket = socket
    }

    @Synchronized fun detach(socket: Socket) {
        if (this.socket === socket) this.socket = null
    }

    @Synchronized fun cancel() {
        cancelled = true
        runCatching { socket?.close() }
    }
}
