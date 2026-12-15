package com.expstudio.pycmd.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.getValue
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.alpha

/** Section heading used across the non-terminal tabs. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text.uppercase(),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(horizontal = 4.dp, vertical = 6.dp),
    )
}

/** Card with the app's flat, outlined look. */
@Composable
fun PyCard(
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(14.dp),
    content: @Composable () -> Unit,
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        // Follows the Appearance screen's corner setting, so changing it
        // changes every card in the app rather than the three that happened
        // to use the theme's shapes.
        shape = RoundedCornerShape(LocalCorner.current.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Column(Modifier.padding(contentPadding)) { content() }
    }
}

/** Small status pill: interpreter state, server count, dirty markers. */
@Composable
fun StatusChip(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    Surface(
        color = color.copy(alpha = 0.14f),
        contentColor = color,
        shape = RoundedCornerShape(999.dp),
        modifier = modifier,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
        ) {
            if (icon != null) {
                Icon(icon, contentDescription = null, modifier = Modifier.size(13.dp))
                Spacer(Modifier.width(5.dp))
            }
            Text(
                text = text,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

/** Primary action with a leading icon; used for Run, Install, Start. */
@Composable
fun ActionButton(
    text: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    containerColor: Color = MaterialTheme.colorScheme.primary,
    contentColor: Color = MaterialTheme.colorScheme.onPrimary,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape((LocalCorner.current - 2).coerceAtLeast(2).dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = containerColor,
            contentColor = contentColor,
        ),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        modifier = modifier,
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** Secondary action, visually quieter than [ActionButton]. */
@Composable
fun GhostButton(
    text: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    /** Red, for the button that deletes something. */
    destructive: Boolean = false,
) {
    val tint = if (destructive) {
        MaterialTheme.colorScheme.error
    } else {
        MaterialTheme.colorScheme.primary
    }
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape((LocalCorner.current - 2).coerceAtLeast(2).dp),
        colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(
            contentColor = tint,
        ),
        border = BorderStroke(
            1.dp,
            if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline,
        ),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
        modifier = modifier,
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(17.dp))
        Spacer(Modifier.width(7.dp))
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/**
 * A row of shortcut keys that scrolls sideways.
 *
 * Phone keyboards hide the characters Python needs most, so the console and
 * editor both put them one tap away.
 */
@Composable
fun KeyStrip(
    keys: List<String>,
    onKey: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        keys.forEach { key ->
            Surface(
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                onClick = { onKey(key) },
            ) {
                Text(
                    text = key.replace("\t", "tab").replace("\n", "nl"),
                    style = MaterialTheme.typography.labelLarge,
                    fontFamily = MonoFamily,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                )
            }
        }
    }
}

/** Empty-state block: an icon, a headline and a hint. */
@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    hint: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.outline,
            modifier = Modifier.size(40.dp),
        )
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(6.dp))
        Text(
            hint,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Thin progress line shown while the engine is busy. */
@Composable
fun BusyRow(label: String, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CircularProgressIndicator(
            strokeWidth = 2.dp,
            modifier = Modifier.size(15.dp),
            color = MaterialTheme.colorScheme.primary,
        )
        Spacer(Modifier.width(10.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Horizontal rule matching the card borders. */
@Composable
fun Divider(modifier: Modifier = Modifier) {
    Box(
        modifier
            .fillMaxWidth()
            .height(1.dp)
            .background(MaterialTheme.colorScheme.outline),
    )
}

/**
 * Bytes, as a person reads them.
 *
 * Shared because three screens count the same thing - a page's folder, a
 * track, a download - and three copies of it drifted apart once already.
 */
internal fun readableSize(bytes: Long): String = when {
    bytes >= 1024L * 1024 -> "%.1f MB".format(bytes / 1024.0 / 1024.0)
    bytes >= 1024 -> "${bytes / 1024} KB"
    else -> "$bytes B"
}

/**
 * PyCmd's on/off switch: one size of thumb that slides across on a soft spring while the track
 * fades to the accent colour, stretches a little under the finger, and gives a light haptic tick.
 * Reduced motion (Appearance) makes it snap. It is a real switch for TalkBack (Role.Switch).
 */
@androidx.compose.runtime.Composable
fun PySwitch(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val reduced = LocalReducedMotion.current
    val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
    val interaction = androidx.compose.runtime.remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val progress by androidx.compose.animation.core.animateFloatAsState(
        targetValue = if (checked) 1f else 0f,
        animationSpec = if (reduced) androidx.compose.animation.core.snap()
        else androidx.compose.animation.core.spring(dampingRatio = 0.75f, stiffness = 520f),
        label = "switch",
    )
    val stretch by androidx.compose.animation.core.animateDpAsState(
        targetValue = if (pressed && enabled && !reduced) 6.dp else 0.dp,
        animationSpec = androidx.compose.animation.core.tween(120),
        label = "switch-press",
    )
    val cs = MaterialTheme.colorScheme
    val p = progress.coerceIn(0f, 1f)
    val track = androidx.compose.ui.graphics.lerp(cs.surfaceVariant, cs.primary, p)
    val edge = androidx.compose.ui.graphics.lerp(cs.outline, cs.primary, p)
    val thumb = androidx.compose.ui.graphics.lerp(cs.onSurfaceVariant, cs.onPrimary, p)
    val width = 50.dp
    val height = 30.dp
    val pad = 4.dp
    val thumbH = height - pad * 2
    val thumbW = thumbH + stretch
    Box(
        modifier
            .size(width, height)
            .alpha(if (enabled) 1f else 0.38f)
            .background(track, androidx.compose.foundation.shape.CircleShape)
            .androidx_border(edge)
            .then(
                if (onCheckedChange != null) Modifier.toggleableSwitch(checked, enabled, interaction) {
                    haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.TextHandleMove)
                    onCheckedChange(it)
                } else Modifier,
            )
            .padding(pad),
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            Modifier
                .androidx_offsetX((width - pad * 2 - thumbW) * progress)
                .size(thumbW, thumbH)
                .androidx_shadow()
                .background(thumb, androidx.compose.foundation.shape.CircleShape),
        )
    }
}

private fun Modifier.androidx_border(c: Color) =
    this.then(Modifier.border(1.dp, c.copy(alpha = 0.6f), androidx.compose.foundation.shape.CircleShape))
private fun Modifier.androidx_offsetX(x: androidx.compose.ui.unit.Dp) = this.then(Modifier.offset(x = x))
private fun Modifier.androidx_shadow() = this.then(Modifier.shadow(2.dp, androidx.compose.foundation.shape.CircleShape))
private fun Modifier.toggleableSwitch(
    checked: Boolean,
    enabled: Boolean,
    interaction: androidx.compose.foundation.interaction.MutableInteractionSource,
    onChange: (Boolean) -> Unit,
) = this.then(
    Modifier.toggleable(
        value = checked,
        enabled = enabled,
        role = androidx.compose.ui.semantics.Role.Switch,
        interactionSource = interaction,
        indication = null,
        onValueChange = onChange,
    ),
)

/**
 * A press you can feel: the thing sinks a little under the finger and springs back. Hand the same
 * [interaction] to the clickable inside, and put this on the outermost piece (the card).
 */
@androidx.compose.runtime.Composable
fun Modifier.pyPressScale(interaction: androidx.compose.foundation.interaction.MutableInteractionSource, depth: Float = 0.97f): Modifier {
    val pressed by interaction.collectIsPressedAsState()
    val reduced = LocalReducedMotion.current
    val k by androidx.compose.animation.core.animateFloatAsState(
        targetValue = if (pressed && !reduced) depth else 1f,
        animationSpec = androidx.compose.animation.core.spring(dampingRatio = 0.55f, stiffness = 650f),
        label = "press",
    )
    return this.then(Modifier.graphicsLayer { scaleX = k; scaleY = k })
}
